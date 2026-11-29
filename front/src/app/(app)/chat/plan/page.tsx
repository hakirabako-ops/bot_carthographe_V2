import { redirect } from "next/navigation";

// L'ancienne page « Plan » est remplacée par « Progression » (plan de formation + roadmap).
export default function PlanPage() {
  redirect("/chat/progression");
}
