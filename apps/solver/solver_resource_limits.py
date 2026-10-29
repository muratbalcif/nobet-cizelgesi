"""OS resource bounds for the isolated CP-SAT child process."""
from __future__ import annotations

import os
import sys


def parse_resource_limits(cpu_seconds: str | None = None, memory_mb: str | None = None) -> tuple[int, int]:
    cpu_value = cpu_seconds if cpu_seconds is not None else os.getenv("SOLVER_MAX_CPU_SECONDS", "300")
    memory_value = memory_mb if memory_mb is not None else os.getenv("SOLVER_MAX_MEMORY_MB", "2048")
    if not cpu_value.isdecimal() or not memory_value.isdecimal():
        raise ValueError("SOLVER_RESOURCE_LIMIT_CONFIG_INVALID")
    cpu_limit, memory_limit = int(cpu_value), int(memory_value)
    if not 1 <= cpu_limit <= 3600 or not 64 <= memory_limit <= 16384:
        raise ValueError("SOLVER_RESOURCE_LIMIT_CONFIG_INVALID")
    return cpu_limit, memory_limit


def apply_resource_limits(cpu_seconds: str | None = None, memory_mb: str | None = None) -> None:
    cpu_limit, memory_limit = parse_resource_limits(cpu_seconds, memory_mb)
    # macOS exposes RLIMIT_AS/RLIMIT_CPU but rejects lowering them in common
    # developer environments. CP-SAT's own time and memory bounds still apply.
    if sys.platform in {"darwin", "win32"}:
        return
    try:
        import resource
        if not hasattr(resource, "RLIMIT_CPU") or not hasattr(resource, "RLIMIT_AS"):
            raise ValueError("SOLVER_RESOURCE_LIMITS_UNAVAILABLE")
        cpu_soft, cpu_hard = resource.getrlimit(resource.RLIMIT_CPU)
        hard_cpu_limit = min(cpu_limit + 1, cpu_hard) if cpu_hard != resource.RLIM_INFINITY else cpu_limit + 1
        soft_cpu_limit = min(cpu_limit, cpu_soft, hard_cpu_limit) if cpu_soft != resource.RLIM_INFINITY else min(cpu_limit, hard_cpu_limit)
        resource.setrlimit(resource.RLIMIT_CPU, (soft_cpu_limit, hard_cpu_limit))
        memory_bytes = memory_limit * 1024 * 1024
        memory_soft, memory_hard = resource.getrlimit(resource.RLIMIT_AS)
        hard_memory_limit = min(memory_bytes, memory_hard) if memory_hard != resource.RLIM_INFINITY else memory_bytes
        soft_memory_limit = min(memory_bytes, memory_soft, hard_memory_limit) if memory_soft != resource.RLIM_INFINITY else min(memory_bytes, hard_memory_limit)
        resource.setrlimit(resource.RLIMIT_AS, (soft_memory_limit, hard_memory_limit))
    except ImportError:
        raise ValueError("SOLVER_RESOURCE_LIMITS_UNAVAILABLE") from None
