"""First installation on an Ubuntu droplet. Run without --install for checks only."""
import argparse
import ipaddress
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys


def settings(domain, proxy):
    return dict(
        DOMAIN=domain,
        COMPOSE_FILE="behind-proxy.yaml" if proxy else "compose.yaml",
        ADMIN_PASSWORD=secrets.token_hex(20),
        CHAT_PASSWORD=secrets.token_hex(10),
        SECRET=secrets.token_hex(32),
    )


def check_dns(domain, expected):
    records = {ipaddress.ip_address(row[4][0])
               for row in socket.getaddrinfo(domain, None, type=socket.SOCK_STREAM)}
    if records != {expected}:
        raise ValueError(f"Expected only {expected}, found {', '.join(map(str, records))}. "
                         "Check the Porkbun A record and conflicting A or AAAA records.")


def check_port(host, port):
    # Bind locally without accepting connections or contacting any remote host.
    with socket.socket() as sock:
        sock.bind((host, port))


def initialize(values):
    data = Path("data")
    if data.is_symlink() or (data.exists() and any(data.iterdir())):
        raise ValueError("Existing data found. Restore the matching .env before starting.")
    data.mkdir(mode=0o700, exist_ok=True)
    data.chmod(0o700)
    os.chown(data, 1000, 1000)
    with Path(".env").open("x") as out:
        for key, value in values.items():
            print(f"{key}={value}", file=out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("domain", help="Full subdomain, e.g. chat.example.com")
    parser.add_argument("ipv4", type=ipaddress.IPv4Address, help="Droplet public IPv4")
    parser.add_argument("--folder", default="", help="Host under a path like /kindle using your existing HTTPS proxy")
    parser.add_argument("--behind-proxy", action="store_true",
                        help="Use an existing HTTPS reverse proxy on this host")
    parser.add_argument("--install", action="store_true", help="Create settings and start containers")
    args = parser.parse_args()
    if args.folder:
        if not re.fullmatch(r"/[A-Za-z0-9_-]+", args.folder):
            parser.error("Use a path like /kindle without a trailing slash.")
        args.behind_proxy = True
    domain = args.domain.lower()
    if len(domain)>253 or len(domain.split("."))<3 or not all(
        re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part)
        for part in domain.split(".")
    ):
        parser.error("Use a plain subdomain without a scheme, path or port.")
    if os.geteuid():
        parser.error("Run with sudo for local port and Docker checks.")
    os.chdir(Path(__file__).resolve().parent)
    os.umask(0o077)
    if Path(".env").exists() or Path(".env").is_symlink():
        sys.exit("Existing .env preserved. Use sudo docker compose ps to inspect your installation.")
    values = settings(domain, args.behind_proxy)
    values["BASE_PATH"] = args.folder
    env = {**os.environ, **values}
    failures = []

    def check(label, fn):
        try:
            fn()
            print("OK:", label)
        except (OSError, ValueError, subprocess.CalledProcessError) as exc:
            failures.append(label)
            print(f"Failed: {label} ({exc})", file=sys.stderr)

    def docker(*args):
        subprocess.run(["docker", *args], env=env, check=True)

    check("DNS matches droplet IPv4", lambda: check_dns(domain, args.ipv4))
    check("Docker daemon", lambda: docker("info", "--format", "{{.ServerVersion}}"))
    check("Compose configuration", lambda: docker("compose", "config", "--quiet"))
    host, ports = ("127.0.0.1", [3000]) if args.behind_proxy else ("0.0.0.0", [80, 443])
    for port in ports:
        check(f"local TCP {host}:{port} available", lambda: check_port(host, port))
    if failures:
        if not args.behind_proxy:
            print("If a host web server owns the web ports, try --behind-proxy.")
        sys.exit("Checks failed. No installation changes made.")
    if not args.install:
        print("Checks passed. Repeat with --install to start Kindlebrain.")
        return
    initialize(values)
    docker("compose", "up", "-d")
    docker("compose", "ps")
    if args.behind_proxy:
        print(f"Forward {domain}{args.folder}/ to http://127.0.0.1:3000 preserving the full path.")
    print(f"Verify https://{domain}{args.folder}/ from another network. Passwords are in .env.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"Setup stopped: {error}. Preserve any created .env and data.")
