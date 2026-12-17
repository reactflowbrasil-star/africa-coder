#!/usr/bin/env python3
"""Deploy Africa/Claw para o servidor da Agência África.

Ordem de preferência:
1. FTPS direto (AGENCIA_FTP_HOST / AGENCIA_FTP_USER / AGENCIA_FTP_PASS)
2. Vault legado DirectAdmin (~/.gemini/vault/credentials.json)

Uso:
    python3 deploy/deploy_agenciaafrica.py            # envia tudo
    python3 deploy/deploy_agenciaafrica.py --dry-run  # lista os arquivos
    python3 deploy/deploy_agenciaafrica.py --only=admin.html,admin_api.php  # só alguns
"""

import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public_html")

# Arquivos do vibe coding (padrão)
VIBE_FILES = [
    "persona.txt",
    "api.php",
    "coder/index.html",
    "coder/api.php",
    "coder/vibe.php",
    "coder/integrations.php",
    "coder/voice-input.js",
    "coder/thinking-orb.js",
    "coder/dot-orb.js",
    "coder/flying-orb.js",
    "coder/composer.js",
    "coder/composer.css",
    "coder/sonar-grid.js",
    "coder/agent-audio.js",
    "coder/prompt-tools.js",
    "coder/qr-camera.js",
    "sites/.htaccess",
    "sites/_shared/africa-ui.css",
]

# Demais arquivos do app: use --all com cuidado (o servidor pode ter versões mais novas)
CORE_FILES = [
    "index.html",
    "landing.html",
    "admin.html",
    "auth.php",
    "admin_api.php",
    "plugin_exec.php",
    ".htaccess",
    "coder/auth.php",
    "coder/plugin_exec.php",
]

UPLOAD_FILES = VIBE_FILES

REMOTE_ROOT = os.environ.get("AGENCIA_FTP_PATH", "public_html")


def existing_files():
    files = []
    for rel in UPLOAD_FILES:
        path = os.path.join(PUBLIC, rel)
        if os.path.isfile(path):
            files.append((rel, path))
        else:
            print(f"[skip] ausente: {rel}")
    return files


def deploy_ftps(files):
    host = os.environ["AGENCIA_FTP_HOST"]
    user = os.environ["AGENCIA_FTP_USER"]
    password = os.environ["AGENCIA_FTP_PASS"]
    failed = 0
    for rel, path in files:
        remote = f"{REMOTE_ROOT}/{rel}"
        r = subprocess.run([
            "curl", "-sS", "--ftp-ssl", "--ftp-pasv", "--ftp-create-dirs", "--fail",
            "--max-time", "120", "--user", f"{user}:{password}",
            "-T", path, f"ftp://{host}/{remote}",
        ], capture_output=True, text=True)
        if r.returncode == 0:
            print(f"[ok] {rel}")
        else:
            failed += 1
            print(f"[erro] {rel}: {r.stderr.strip()[:200]}")
    return failed


def deploy_directadmin(files):
    vault = os.path.expanduser("~/.gemini/vault/credentials.json")
    with open(vault, "r", encoding="utf-8") as fh:
        creds = json.load(fh)["agencia_africa"]

    args = [
        "curl", "-sS", "-u", f"{creds['user']}:{creds['pass']}",
        "-F", "action=upload",
        "-F", "path=/domains/agenciaafrica.com.br/public_html/stream",
    ]
    for i, (rel, path) in enumerate(files, start=1):
        args += ["-F", f"file{i}=@{path}"]
    args.append(f"{creds['url']}/CMD_API_FILE_MANAGER")

    r = subprocess.run(args, capture_output=True, text=True)
    ok = r.returncode == 0 and "error=0" in r.stdout
    print("deploy DirectAdmin:", "ok" if ok else "falhou", r.stdout[:300])
    return 0 if ok else 1


def main():
    global UPLOAD_FILES
    if "--all" in sys.argv:
        UPLOAD_FILES = VIBE_FILES + CORE_FILES
    for arg in sys.argv:
        if arg.startswith("--only="):
            wanted = {f.strip() for f in arg.split("=", 1)[1].split(",") if f.strip()}
            UPLOAD_FILES = [f for f in VIBE_FILES + CORE_FILES if f in wanted]
            missing = wanted - set(UPLOAD_FILES)
            if missing:
                print("[aviso] fora do manifesto:", ", ".join(sorted(missing)))
    files = existing_files()
    if not files:
        print("Nada para enviar.")
        return 1
    print(f"{len(files)} arquivo(s) para {REMOTE_ROOT}")
    if "--dry-run" in sys.argv:
        for rel, _ in files:
            print(" -", rel)
        return 0

    if os.environ.get("AGENCIA_FTP_HOST") and os.environ.get("AGENCIA_FTP_PASS"):
        failed = deploy_ftps(files)
        print("Falhas:", failed)
        return 0 if failed == 0 else 1

    if os.path.isfile(os.path.expanduser("~/.gemini/vault/credentials.json")):
        return deploy_directadmin(files)

    print("Sem credenciais: defina AGENCIA_FTP_HOST/AGENCIA_FTP_USER/AGENCIA_FTP_PASS "
          "ou crie ~/.gemini/vault/credentials.json.")
    return 2


if __name__ == "__main__":
    sys.exit(main())
