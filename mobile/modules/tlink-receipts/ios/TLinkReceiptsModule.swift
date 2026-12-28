import ExpoModulesCore
import Foundation
import ImageIO
import Vision

public class TLinkReceiptsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TLinkReceipts")
    AsyncFunction("readText") { (photo: String) throws -> String in
      guard photo.utf8.count <= 1_500_000, photo.hasPrefix("/9j/"),
            let data = Data(base64Encoded: photo),
            let source = CGImageSourceCreateWithData(data as CFData, nil),
            let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let width = info[kCGImagePropertyPixelWidth] as? Int, (1...1800).contains(width),
            let height = info[kCGImagePropertyPixelHeight] as? Int, (1...1800).contains(height),
            let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
      else { return "" }

      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.recognitionLanguages = ["en-US"]
      request.usesLanguageCorrection = false
      try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
      // A receipt often has the total and price in separate columns. Match only
      // observations on the same physical line and keep the original row order.
      let observations = (request.results ?? []).sorted { $0.boundingBox.midY > $1.boundingBox.midY }
      var rows = [[VNRecognizedTextObservation]]()
      for item in observations {
        if let row = rows.last?.first?.boundingBox,
           abs(row.midY - item.boundingBox.midY) < min(row.height, item.boundingBox.height) / 2 {
          rows[rows.count - 1].append(item)
        } else {
          rows.append([item])
        }
      }
      let text = rows.map { row in
        row.sorted { $0.boundingBox.minX < $1.boundingBox.minX }
          .compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
      }.joined(separator: "\n")
      return text.utf16.count <= 16_384 ? text : ""
    }.runOnQueue(.global(qos: .userInitiated))
  }
}
