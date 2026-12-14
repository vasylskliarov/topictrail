"""Check the current test identity and the actual TopicTrail process on Windows."""
import ctypes as c
from ctypes import wintypes as w
import os

TOKEN_QUERY = 0x0008
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
TOKEN_USER, TOKEN_ELEVATION_TYPE, TOKEN_ELEVATION = 1, 18, 20
DEFAULT_TOKEN = 1  # No linked administrator token.


def verify(expected_sid, pid=None):
    if os.name != "nt" or not expected_sid:
        raise RuntimeError("A Windows account SID is required")
    kernel = c.WinDLL("kernel32", use_last_error=True)
    adv = c.WinDLL("advapi32", use_last_error=True)
    kernel.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
    kernel.OpenProcess.restype = w.HANDLE
    kernel.CloseHandle.argtypes = [w.HANDLE]
    adv.OpenProcessToken.argtypes = [w.HANDLE, w.DWORD, c.POINTER(w.HANDLE)]
    adv.GetTokenInformation.argtypes = [w.HANDLE, w.DWORD, w.LPVOID, w.DWORD, c.POINTER(w.DWORD)]
    adv.ConvertSidToStringSidW.argtypes = [w.LPVOID, c.POINTER(w.LPWSTR)]
    kernel.LocalFree.argtypes = [w.LPVOID]
    kernel.LocalFree.restype = w.LPVOID

    def checked(ok):
        if not ok:
            raise c.WinError(c.get_last_error())
        return ok

    if pid is None and c.WinDLL("shell32").IsUserAnAdmin():
        raise RuntimeError("Test process belongs to Administrators")
    process = checked(kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid or os.getpid()))
    token = w.HANDLE()
    try:
        checked(adv.OpenProcessToken(process, TOKEN_QUERY, c.byref(token)))

        def read(kind, dest):
            length = w.DWORD()
            checked(adv.GetTokenInformation(token, kind, c.byref(dest), c.sizeof(dest), c.byref(length)))
            return dest

        if read(TOKEN_ELEVATION, w.DWORD()).value or read(TOKEN_ELEVATION_TYPE, w.DWORD()).value != DEFAULT_TOKEN:
            raise RuntimeError("Elevated or split token detected")
        # TOKEN_USER starts with SID_AND_ATTRIBUTES.Sid. Keep its backing buffer alive.
        user = read(TOKEN_USER, c.create_string_buffer(512))
        sid = w.LPWSTR()
        checked(adv.ConvertSidToStringSidW(c.c_void_p.from_buffer(user), c.byref(sid)))
        try:
            if sid.value != expected_sid:
                raise RuntimeError("Unexpected Windows process identity")
        finally:
            kernel.LocalFree(c.cast(sid, w.LPVOID))
    finally:
        if token.value:
            kernel.CloseHandle(token)
        kernel.CloseHandle(process)
