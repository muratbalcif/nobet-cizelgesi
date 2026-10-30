#!/usr/bin/env python3
"""F4-08 PostgreSQL backup and isolated restore drill. Requires docker, age, Python 3.11+.
No production restore action exists in this tool. The drill never mounts application volumes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = ROOT / "infra/production/compose.yaml"
ENV_FILE = ROOT / "infra/production/.env.production"
PREFIX = "nobet-f408-drill-"
CHECK_SQL = """
DO $$
BEGIN
 IF EXISTS (
   SELECT 1 FROM "Schedule" s
   LEFT JOIN "ScheduleRevision" r ON r.id=s."currentPublishedRevisionId"
     AND r."organizationId"=s."organizationId" AND r."scheduleId"=s.id
   WHERE s."currentPublishedRevisionId" IS NOT NULL
     AND (r.id IS NULL OR r.status::text <> 'PUBLISHED')
 ) THEN RAISE EXCEPTION 'PUBLISHED_POINTER_INVALID'; END IF;
 IF EXISTS (
   SELECT 1 FROM "Assignment" a
   LEFT JOIN "ScheduleRevision" r ON r.id=a."revisionId" AND r."organizationId"=a."organizationId"
   LEFT JOIN "ShiftInstance" sh ON sh.id=a."shiftId"
     AND sh."organizationId"=a."organizationId" AND sh."revisionId"=a."revisionId"
   LEFT JOIN "Employee" e ON e.id=a."employeeId" AND e."organizationId"=a."organizationId"
   WHERE r.id IS NULL OR sh.id IS NULL OR e.id IS NULL
 ) THEN RAISE EXCEPTION 'ASSIGNMENT_RELATION_INVALID'; END IF;
 IF EXISTS (SELECT 1 FROM "AuditEvent" GROUP BY "eventId" HAVING count(*)>1)
 THEN RAISE EXCEPTION 'AUDIT_EVENT_DUPLICATE'; END IF;
 IF EXISTS (SELECT 1 FROM "OutboxEvent" GROUP BY "eventId" HAVING count(*)>1)
 THEN RAISE EXCEPTION 'OUTBOX_EVENT_DUPLICATE'; END IF;
END $$;
"""


def require(exe: str) -> None:
    if not shutil.which(exe):
        raise RuntimeError(f"Missing executable: {exe}")


def run(args: list[str], *, input_bytes: bytes | None = None, timeout: int = 120) -> subprocess.CompletedProcess:
    return subprocess.run(args, input=input_bytes, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=timeout, check=True)


def digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def ensure_private_dir(path: Path) -> None:
    if path.is_symlink():
        raise RuntimeError("Symlink backup directory rejected")
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_mode & 0o077:
        raise RuntimeError("Backup directory must be mode 0700")
    if not path.is_dir():
        raise RuntimeError("Backup destination is not a directory")


def backup(args: argparse.Namespace) -> None:
    require("docker")
    require("age")
    if not args.recipient.startswith("age1"):
        raise RuntimeError("Use a validated age public recipient (age1...)")
    if not args.env_file.is_file():
        raise RuntimeError("Production environment file missing")
    ensure_private_dir(args.output_dir)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name = f"nobet-pg-{stamp}-{uuid.uuid4().hex[:8]}"
    destination = args.output_dir / (name + ".dump.age")
    temporary = args.output_dir / (name + ".partial")
    started = time.monotonic()
    compose = ["docker", "compose", "--env-file", str(args.env_file),
               "-f", str(COMPOSE), "exec", "-T", "postgres"]
    # Compose service environment expands POSTGRES_USER/POSTGRES_DB only in the container.
    dump = compose + ["sh", "-c", 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges']
    original_mask = os.umask(0o077)
    try:
        # Stream dump directly to age; never write an unencrypted dump to disk.
        with temporary.open("xb") as encrypted_file:
            source = subprocess.Popen(dump, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            assert source.stdout is not None
            crypto = subprocess.Popen(["age", "-r", args.recipient], stdin=source.stdout,
                                      stdout=encrypted_file, stderr=subprocess.PIPE)
            source.stdout.close()
            _, crypto_error = crypto.communicate(timeout=args.timeout)
            _, dump_error = source.communicate(timeout=args.timeout)
            if source.returncode or crypto.returncode:
                raise RuntimeError(f"Backup failed (pg_dump={source.returncode}, age={crypto.returncode}); inspect restricted operator logs")
            encrypted_file.flush()
            os.fsync(encrypted_file.fileno())
        if temporary.stat().st_size < 100:
            raise RuntimeError("Encrypted dump unexpectedly small")
        temporary.rename(destination)
        manifest = {
            "format": "pg_dump-custom+age-v1",
            "createdAtUtc": stamp,
            "file": destination.name,
            "sha256": digest(destination),
            "encryptedBytes": destination.stat().st_size,
            "elapsedSeconds": round(time.monotonic() - started, 2),
            "verifiedRestore": False,
            "containsPersonalData": True,
        }
        manifest_file = args.output_dir / (name + ".manifest.json")
        with manifest_file.open("x", encoding="utf-8") as output:
            json.dump(manifest, output, indent=2)
            output.write("\n")
        print(json.dumps({"status": "BACKUP_ENCRYPTED", "manifest": str(manifest_file),
                          "elapsedSeconds": manifest["elapsedSeconds"]}))
    finally:
        os.umask(original_mask)
        temporary.unlink(missing_ok=True)


def restore_drill(args: argparse.Namespace) -> None:
    require("docker")
    require("age")
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    if manifest.get("format") != "pg_dump-custom+age-v1":
        raise RuntimeError("Unsupported backup manifest")
    filename = manifest.get("file")
    if not isinstance(filename, str) or Path(filename).name != filename or not filename.endswith(".dump.age"):
        raise RuntimeError("Unsafe backup filename")
    encrypted_path = args.manifest.parent / filename
    if encrypted_path.is_symlink() or digest(encrypted_path) != manifest.get("sha256"):
        raise RuntimeError("Encrypted backup checksum mismatch")
    if not args.identity.is_file():
        raise RuntimeError("Age identity is missing")
    name = PREFIX + uuid.uuid4().hex[:12]
    password = secrets.token_urlsafe(32)
    started = time.monotonic()
    created = False
    try:
        # No ports, mounts or production database/network connections.
        run(["docker", "run", "--detach", "--rm", "--name", name,
             "--network", "none", "-e", f"POSTGRES_PASSWORD={password}",
             "postgres:16-alpine"], timeout=90)
        created = True
        ready = False
        for _ in range(30):
            status = subprocess.run(["docker", "exec", name, "pg_isready", "-U", "postgres"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if status.returncode == 0:
                ready = True
                break
            time.sleep(1)
        if not ready:
            raise RuntimeError("Disposable PostgreSQL did not become ready")
        run(["docker", "exec", name, "createdb", "-U", "postgres", "nobet_restore"])
        with encrypted_path.open("rb") as encrypted_file:
            decrypt = subprocess.Popen(["age", "-d", "-i", str(args.identity)],
                                       stdin=encrypted_file, stdout=subprocess.PIPE,
                                       stderr=subprocess.PIPE)
            assert decrypt.stdout is not None
            restore = subprocess.Popen(["docker", "exec", "-i", name, "pg_restore",
                                        "-U", "postgres", "-d", "nobet_restore",
                                        "--no-owner", "--no-privileges", "--exit-on-error"],
                                       stdin=decrypt.stdout, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.PIPE)
            decrypt.stdout.close()
            _, restore_error = restore.communicate(timeout=args.timeout)
            _, decrypt_error = decrypt.communicate(timeout=args.timeout)
            if decrypt.returncode or restore.returncode:
                raise RuntimeError("Isolated restore or decryption failed; do not trust this backup")
        run(["docker", "exec", "-i", name, "psql", "-U", "postgres", "-d", "nobet_restore",
             "--no-psqlrc", "-v", "ON_ERROR_STOP=1", "-q"], input_bytes=CHECK_SQL.encode())
        # No user rows or counts are printed; only validation outcome.
        print(json.dumps({"status": "ISOLATED_RESTORE_PASSED", "integrity": "PASS",
                          "elapsedSeconds": round(time.monotonic() - started, 2),
                          "sourceSha256": manifest["sha256"]}))
    finally:
        if created:
            subprocess.run(["docker", "rm", "--force", name], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=30)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    create = sub.add_parser("backup")
    create.add_argument("--recipient", required=True, help="Age PUBLIC key, never the private key")
    create.add_argument("--output-dir", required=True, type=Path)
    create.add_argument("--env-file", type=Path, default=ENV_FILE)
    create.add_argument("--timeout", type=int, default=3600)
    drill = sub.add_parser("restore-drill")
    drill.add_argument("--manifest", required=True, type=Path)
    drill.add_argument("--identity", required=True, type=Path)
    drill.add_argument("--timeout", type=int, default=3600)
    args = parser.parse_args()
    try:
        if args.operation == "backup":
            backup(args)
        else:
            restore_drill(args)
        return 0
    except (RuntimeError, OSError, subprocess.SubprocessError, ValueError) as exc:
        # Avoid echoing child stderr that may contain credentials or person data.
        print(f"F4-08 failed: {type(exc).__name__}: {str(exc) if isinstance(exc, RuntimeError) else 'operator action required'}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
