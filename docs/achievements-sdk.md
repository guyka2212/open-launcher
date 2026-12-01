# Achievements SDK

Open Launcher gives every game it starts a tiny local web server for unlocking achievements. There's nothing to install: the launcher passes three environment variables to your game.

| Variable | Example |
|---|---|
| `OPEN_LAUNCHER_SDK_URL` | `http://127.0.0.1:53817` |
| `OPEN_LAUNCHER_SDK_TOKEN` | a random secret for this play session |
| `OPEN_LAUNCHER_GAME_ID` | your game's id |

When the game isn't started by Open Launcher, the variables are missing; skip the calls in that case.

## 1. Define your achievements

In the app, open your game in the **Creator dashboard** and go to **Achievements**. Give each one an **API name** (letters, numbers, `_`, `.`, `-`), a name and a description. The API name is what your game sends; players see the name.

## 2. Unlock from your game

Send `POST {OPEN_LAUNCHER_SDK_URL}/v1/achievements/{apiName}` with the header `Authorization: Bearer {OPEN_LAUNCHER_SDK_TOKEN}`. The launcher answers `202` and records it for the signed-in player. Unlocking the same achievement twice is harmless.

`GET {OPEN_LAUNCHER_SDK_URL}/v1/ping` (same header) returns `200` if the launcher is listening.

### C# (Unity)

```csharp
using System;
using System.Collections;
using UnityEngine.Networking;

public static class OpenLauncher
{
    static readonly string Url = Environment.GetEnvironmentVariable("OPEN_LAUNCHER_SDK_URL");
    static readonly string Token = Environment.GetEnvironmentVariable("OPEN_LAUNCHER_SDK_TOKEN");

    // Use with StartCoroutine(OpenLauncher.Unlock("first_win"));
    public static IEnumerator Unlock(string apiName)
    {
        if (string.IsNullOrEmpty(Url)) yield break;
        using var req = new UnityWebRequest($"{Url}/v1/achievements/{apiName}", "POST");
        req.SetRequestHeader("Authorization", $"Bearer {Token}");
        yield return req.SendWebRequest();
    }
}
```

### GDScript (Godot 4)

```gdscript
func unlock(api_name: String) -> void:
    var url := OS.get_environment("OPEN_LAUNCHER_SDK_URL")
    if url.is_empty():
        return
    var http := HTTPRequest.new()
    add_child(http)
    http.request_completed.connect(func(_r, _c, _h, _b): http.queue_free())
    http.request("%s/v1/achievements/%s" % [url, api_name],
        ["Authorization: Bearer " + OS.get_environment("OPEN_LAUNCHER_SDK_TOKEN")],
        HTTPClient.METHOD_POST)
```

### JavaScript (Electron, Node)

```js
async function unlock(apiName) {
  const url = process.env.OPEN_LAUNCHER_SDK_URL;
  if (!url) return;
  await fetch(`${url}/v1/achievements/${apiName}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPEN_LAUNCHER_SDK_TOKEN}` },
  }).catch(() => {});
}
```

### Python

```python
import os, urllib.request

def unlock(api_name: str) -> None:
    url = os.environ.get("OPEN_LAUNCHER_SDK_URL")
    if not url:
        return
    req = urllib.request.Request(f"{url}/v1/achievements/{api_name}", method="POST",
        headers={"Authorization": f"Bearer {os.environ['OPEN_LAUNCHER_SDK_TOKEN']}"})
    try:
        urllib.request.urlopen(req, timeout=2)
    except OSError:
        pass
```

## Cloud saves

You don't need code for cloud saves. On the **Store page** tab, set **Save folder** to where your game writes its saves, starting with one of:

| Placeholder | Windows | macOS | Linux |
|---|---|---|---|
| `{documents}` | `Documents` | `~/Documents` | `~/Documents` |
| `{appdata}` | `%APPDATA%` | `~/Library/Application Support` | `~/.local/share` |
| `{localappdata}` | `%LOCALAPPDATA%` | `~/Library/Application Support` | `~/.local/share` |
| `{home}` | your user folder | `~` | `~` |
| `{install}` | the game's install folder | | |

Example: `{appdata}/Starfall/saves`. After each session the launcher uploads the folder (up to 4 MB zipped) if it changed. Before the next launch on another computer, it restores the cloud copy when the local one hasn't changed since the last sync; the old folder is kept next to it as `<folder>.backup`.
