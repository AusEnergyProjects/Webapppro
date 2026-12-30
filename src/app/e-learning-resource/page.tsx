import { permanentRedirect } from "next/navigation";

export default function LegacyELearningResourcePage() {
  permanentRedirect("/guides");
}
