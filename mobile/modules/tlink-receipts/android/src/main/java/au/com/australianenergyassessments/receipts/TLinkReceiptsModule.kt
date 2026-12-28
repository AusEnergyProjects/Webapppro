package au.com.australianenergyassessments.receipts

import android.content.Context
import android.graphics.BitmapFactory
import android.util.Base64
import com.googlecode.tesseract.android.TessBaseAPI
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class TLinkReceiptsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TLinkReceipts")
    AsyncFunction("readText") Coroutine { photo: String ->
      val context = requireNotNull(appContext.reactContext).applicationContext
      withContext(Dispatchers.Default) { recognise(context, photo) }
    }
  }

  // Tesseract requires a real language file. Only the bundled model is copied,
  // on the first scan. Neither the decoded pixels nor text are written to disk.
  private fun modelPath(context: Context): String {
    val root = File(context.noBackupFilesDir, "tlink-ocr-4.1.0")
    val directory = File(root, "tessdata")
    val model = File(directory, "eng.traineddata")
    if (model.length() != 4_113_088L) {
      check(directory.isDirectory || directory.mkdirs())
      val temp = File.createTempFile("eng", ".part", directory)
      try {
        context.assets.open("tlink-receipts/eng.traineddata").use { source ->
          temp.outputStream().use { stream -> source.copyTo(stream) }
        }
        check(temp.length() == 4_113_088L && temp.renameTo(model))
      } finally {
        if (temp.exists()) temp.delete()
      }
    }
    return root.absolutePath + File.separator
  }

  private fun recognise(context: Context, photo: String): String {
    require(photo.length <= 1_500_000 && photo.startsWith("/9j/"))
    val bytes = Base64.decode(photo, Base64.NO_WRAP)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    require(bounds.outWidth in 1..1800 && bounds.outHeight in 1..1800)
    val bitmap = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
    try {
      val engine = TessBaseAPI()
      try {
        check(engine.init(modelPath(context), "eng", TessBaseAPI.OEM_LSTM_ONLY))
        engine.setPageSegMode(TessBaseAPI.PageSegMode.PSM_SINGLE_BLOCK)
        engine.setImage(bitmap)
        val text = engine.getUTF8Text().orEmpty()
        return if (text.length <= 16_384) text else ""
      } finally {
        engine.recycle()
      }
    } finally {
      bitmap.recycle()
    }
  }
}
