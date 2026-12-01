// Fills the download buttons from the latest GitHub release.
// Without a release (or if the GitHub API is unreachable) every link falls back to the Releases page.
(() => {
  const REPO = "guyka2212/open-launcher";
  const RELEASES = `https://github.com/${REPO}/releases`;

  const detectOs = () => {
    const ua = navigator.userAgent.toLowerCase();
    if (/android/.test(ua)) return "android";
    if (/mac/.test(ua)) return "macos";
    if (/linux|x11/.test(ua)) return "linux";
    if (/win/.test(ua)) return "windows";
    return null;
  };

  // Which assets go where, best option first. Tauri names them e.g. "Open Launcher_0.1.0_x64-setup.exe".
  const KINDS = {
    windows: [
      { test: /-setup\.exe$/i, label: "Installer (.exe)" },
      { test: /\.msi$/i, label: "Installer (.msi)" },
    ],
    macos: [{ test: /universal\.dmg$|\.dmg$/i, label: "Disk image (.dmg)" }],
    linux: [
      { test: /\.AppImage$/i, label: "AppImage" },
      { test: /\.deb$/i, label: "Debian / Ubuntu (.deb)" },
      { test: /\.rpm$/i, label: "Fedora / openSUSE (.rpm)" },
    ],
    android: [{ test: /_android\.apk$|\.apk$/i, label: "APK (Android 7+)" }],
  };
  const OS_LABEL = { windows: "Windows", macos: "macOS", linux: "Linux", android: "Android" };

  const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
  const os = detectOs();

  const link = (href, label, size) => {
    const a = document.createElement("a");
    a.className = "dl-link";
    a.href = href;
    a.rel = "noopener";
    a.textContent = label;
    if (size) {
      const s = document.createElement("small");
      s.textContent = size;
      a.append(s);
    }
    return a;
  };

  const fallback = () => {
    for (const card of document.querySelectorAll(".dl[data-os]")) {
      card.querySelector("[data-links]").replaceChildren(link(RELEASES, "See all releases"));
    }
  };

  if (os && OS_LABEL[os]) {
    document.getElementById("hero-download-label").textContent = `Download for ${OS_LABEL[os]}`;
    document.querySelector(`.dl[data-os="${os}"]`)?.classList.add("current");
  }

  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((release) => {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const date = new Date(release.published_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
      document.getElementById("release-line").textContent = `Latest release: ${release.tag_name}, published ${date}.`;
      document.getElementById("hero-version").textContent = `${release.tag_name} is out`;

      for (const [key, kinds] of Object.entries(KINDS)) {
        const box = document.querySelector(`.dl[data-os="${key}"] [data-links]`);
        const found = [];
        for (const kind of kinds) {
          const asset = assets.find((a) => kind.test.test(a.name));
          if (asset) found.push({ asset, label: kind.label });
        }
        box.replaceChildren(
          ...(found.length
            ? found.map(({ asset, label }) => link(asset.browser_download_url, label, mb(asset.size)))
            : [link(release.html_url, "See this release")]),
        );
        if (key === os && found[0]) {
          document.getElementById("hero-download").href = found[0].asset.browser_download_url;
          document.getElementById("hero-fine").textContent = `${found[0].asset.name} · ${mb(found[0].asset.size)} · ${release.tag_name}`;
        }
      }
    })
    .catch(fallback);
})();
