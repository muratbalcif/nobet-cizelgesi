import signal
import time

# Synthetic solver stand-in used only to verify timeout and cancellation cleanup.
signal.signal(signal.SIGTERM, signal.SIG_IGN)
time.sleep(30)
