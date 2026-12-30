import { useT } from "./i18n.js";
import { keepPlace } from "./place.js";

export function SignInButton({ provider, visitor = false }: { provider: "github" | "google"; visitor?: boolean }) {
  const t = useT();
  return <p><a className={visitor ? "button" : "button primary"} href={`/api/auth/${provider}/start${visitor ? "?visitor" : ""}`} onClick={() => { if (!visitor) keepPlace(); }}>{t(provider === "github" ? "signin.withGithub" : "signin.withGoogle")}</a></p>;
}
