# Deploying Ai-X-Web (WebAssembly / Static Web Host)

`Ai-X-Web` requires **no backend server, no database, and no `SharedArrayBuffer` / COOP+COEP headers**. Any static web host that serves `web/` over HTTP/HTTPS works out of the box.

## Recommended MIME Types

| Extension | Content-Type |
| --- | --- |
| `.wasm` | `application/wasm` |
| `.js`, `.mjs` | `text/javascript` |
| `.json` | `application/json` |
| `.css` | `text/css` |
| `.img`, `.rom` | `application/octet-stream` |

*(Note: `aix_web.js` automatically falls back to `ArrayBuffer` instantiation if a host omits `application/wasm`, though configuring it enables faster streaming compilation.)*

## 1. Localhost (Python 3)

```bash
python3 web/serve.py 8080
# Open http://localhost:8080/
```

## 2. GitHub Pages

1. Copy the contents of `web/` to your repo's `docs/` folder (or a `gh-pages` branch).
2. Add an empty `.nojekyll` file in the root of the published folder.
3. Enable **Settings → Pages → Deploy from branch**.
4. GitHub Pages serves `.wasm` with `application/wasm` automatically.

## 3. Cloudflare Pages

- **Build command:** *(none)*
- **Build output directory:** `web`
- Ensure `amigasys_web.img` stays under Cloudflare Pages' 25 MiB per-file limit (or increase via R2 if you stage a larger custom disk image).

## 4. Netlify

- Drag-and-drop the `web/` directory in the Netlify dashboard, or set `publish = "web"` in `netlify.toml`.
- Optional `_headers` file inside `web/`:

```text
/*.wasm
  Content-Type: application/wasm
  Cache-Control: public, max-age=86400
```

## 5. Nginx

```nginx
server {
    listen 80;
    server_name aixweb.example.com;
    root /var/www/ai-x-web;
    index index.html;

    include /etc/nginx/mime.types;
    types {
        application/wasm wasm;
    }

    location /assets/ {
        add_header Cache-Control "public, max-age=86400";
    }
}
```

## 6. Apache

```apache
AddType application/wasm .wasm
<FilesMatch "\.(wasm|rom|img)$">
    Header set Cache-Control "public, max-age=86400"
</FilesMatch>
```

## Notes on Disk Persistence

Writes to `web0` (`amigasys_web.img`) happen in browser RAM. Click **Save Disk** in the top bar at any time to download `amigasys_web_snapshot.img`, and use **Load Disk** (or the landing page override) to resume from your saved disk later. Warm **Reboot** preserves all disk changes made during the current session.
