const RELEASE = "https://github.com/pikos-app/pikos/releases/latest/download/";

const INSTALLERS: Record<string, string> = {
  appimage: "Pikos-linux-x86_64.AppImage",
  deb: "Pikos-linux-x86_64.deb",
  mac: "Pikos-macos-universal.dmg",
};

/** Redirects a /get/ link to the newest installer on GitHub, and records nothing. */
export function downloadResponse(installer: string): Response {
  if (!Object.hasOwn(INSTALLERS, installer)) return new Response("Not found", { status: 404 });

  return Response.redirect(RELEASE + INSTALLERS[installer], 302);
}
