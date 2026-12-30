import { permanentRedirect } from "next/navigation";

export default function LegacyBookPage() {
  permanentRedirect("/book-an-assessment");
}
