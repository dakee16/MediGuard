import { redirect } from "next/navigation";

// No landing page: the app opens on Nexus (no login: AuthGate starts demo mode automatically).
export default function Root() {
  redirect("/nexus");
}
