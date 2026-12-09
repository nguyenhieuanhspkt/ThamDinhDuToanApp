# -*- coding: utf-8 -*-
"""
msc_webview_auth.py - Cửa sổ WebView tương tác đăng nhập Cổng Mua Sắm Công (muasamcong.mof.gov.vn)
Cho phép người dùng tự nhập ID, Mật khẩu, xác minh reCAPTCHA và mã OTP Google Authenticator
trực tiếp trên cửa sổ trình duyệt hiển thị; tự động thu nhận Bearer Token hợp lệ sau khi đăng nhập xong.
"""

import json
import re
import threading
import time
from datetime import datetime
from typing import Any, Dict, Optional

import msc_matcher

LOGIN_ENTRY_URL = "https://muasamcong.mof.gov.vn/epricefe/"
JWT_REGEX = re.compile(r"eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}")

_state_lock = threading.Lock()
_cancel_event = threading.Event()
_worker_thread: Optional[threading.Thread] = None

_state: Dict[str, Any] = {
    "status": "IDLE",  # IDLE | LAUNCHING | WAITING_LOGIN | VERIFYING | SUCCESS | CANCELLED | ERROR
    "message": "Sẵn sàng mở cửa sổ đăng nhập Mua Sắm Công.",
    "started_at": None,
    "finished_at": None,
    "username": "",
    "full_name": "",
    "expires_at": "",
    "remaining_str": "",
    "max_age_hours": 0,
}


def _set_state(**kwargs: Any) -> None:
    with _state_lock:
        _state.update(kwargs)


def get_webview_login_status() -> Dict[str, Any]:
    with _state_lock:
        return dict(_state)


def _is_valid_egp_bearer(token: str) -> Optional[Dict[str, Any]]:
    """Kiểm tra chuỗi có phải là Access Token JWT hợp lệ, chưa hết hạn của cổng e-GP không."""
    info = msc_matcher.decode_jwt_info(token)
    if not info.get("valid") or info.get("is_expired"):
        return None
    iss = (info.get("iss") or "").lower()
    # Chấp nhận JWT do realm e-GP cấp (muasamcong.mof.gov.vn hoặc muasamcong.mpi.gov.vn)
    if iss and ("muasamcong." not in iss and "/realms/egp" not in iss):
        return None
    return info


def _extract_token_from_text(text: str) -> Optional[str]:
    if not text or "eyJ" not in text:
        return None
    for match in JWT_REGEX.findall(text):
        if _is_valid_egp_bearer(match):
            return match
    return None


def _launch_browser(p):
    """Khởi chạy trình duyệt hiển thị (ưu tiên Chrome -> Edge -> Chromium tích hợp)."""
    launch_args = ["--window-size=1220,840"]
    for channel in ("chrome", "msedge", None):
        try:
            if channel:
                return p.chromium.launch(headless=False, channel=channel, args=launch_args)
            return p.chromium.launch(headless=False, args=launch_args)
        except Exception:
            continue
    raise RuntimeError(
        "Không tìm thấy trình duyệt Chrome/Edge hoặc Chromium của Playwright. "
        "Vui lòng kiểm tra cài đặt trình duyệt trên máy."
    )


def _run_webview_worker(max_age_hours: float = 0, timeout_seconds: int = 300) -> None:
    captured = {"token": None}

    def try_capture_token(candidate: str) -> None:
        if captured["token"] or not candidate:
            return
        if _is_valid_egp_bearer(candidate):
            captured["token"] = candidate.strip()

    def attach_page_listeners(page) -> None:
        def on_request(req):
            if captured["token"]:
                return
            try:
                url = req.url or ""
                if "muasamcong." not in url:
                    return
                auth_header = req.headers.get("authorization") or req.headers.get("Authorization") or ""
                if auth_header.lower().startswith("bearer "):
                    try_capture_token(auth_header[7:].strip())
            except Exception:
                pass

        def on_response(resp):
            if captured["token"]:
                return
            try:
                url = resp.url or ""
                if "muasamcong." not in url:
                    return
                # Ưu tiên bắt ngay phản hồi OIDC token từ Keycloak
                if "/protocol/openid-connect/token" in url or "/auth/" in url or "/api/" in url:
                    ct = (resp.headers.get("content-type") or "").lower()
                    if "json" in ct and resp.status == 200:
                        body_text = resp.text()
                        if "access_token" in body_text:
                            try:
                                j = json.loads(body_text)
                                if isinstance(j, dict) and j.get("access_token"):
                                    try_capture_token(str(j["access_token"]))
                            except Exception:
                                tok = _extract_token_from_text(body_text)
                                if tok:
                                    try_capture_token(tok)
            except Exception:
                pass

        page.on("request", on_request)
        page.on("response", on_response)

    def scan_storage_for_token(context) -> Optional[str]:
        for pg in list(context.pages):
            try:
                if pg.is_closed():
                    continue
                if "muasamcong." not in (pg.url or ""):
                    continue
                vals = pg.evaluate(
                    """() => {
                        const out = [];
                        try {
                            for (let i = 0; i < localStorage.length; i++) {
                                const k = localStorage.key(i);
                                const v = localStorage.getItem(k);
                                if (v && v.includes('eyJ')) out.push(v);
                            }
                        } catch (e) {}
                        try {
                            for (let i = 0; i < sessionStorage.length; i++) {
                                const k = sessionStorage.key(i);
                                const v = sessionStorage.getItem(k);
                                if (v && v.includes('eyJ')) out.push(v);
                            }
                        } catch (e) {}
                        return out;
                    }"""
                )
                for raw_val in vals or []:
                    tok = _extract_token_from_text(str(raw_val))
                    if tok:
                        return tok
            except Exception:
                continue
        return None

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        _set_state(
            status="ERROR",
            message="Chưa cài đặt Playwright (pip install playwright) để mở cửa sổ WebView.",
            finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        )
        return

    browser = None
    try:
        _set_state(
            status="LAUNCHING",
            message="Đang khởi động cửa sổ trình duyệt Mua Sắm Công...",
            started_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            finished_at=None,
            max_age_hours=max_age_hours,
        )

        with sync_playwright() as p:
            browser = _launch_browser(p)
            context = browser.new_context(
                ignore_https_errors=True,
                viewport={"width": 1180, "height": 780},
            )
            context.on("page", attach_page_listeners)

            page = context.new_page()
            attach_page_listeners(page)

            _set_state(
                status="WAITING_LOGIN",
                message=(
                    "Cửa sổ Mua Sắm Công đã mở. Vui lòng bấm Đăng nhập, nhập ID + Mật khẩu, "
                    "xác minh reCAPTCHA và mã OTP Google Authenticator. "
                    "App sẽ tự động lấy Bearer Token ngay khi đăng nhập thành công!"
                ),
            )

            try:
                page.goto(LOGIN_ENTRY_URL, wait_until="domcontentloaded", timeout=45000)
            except Exception:
                # Vẫn giữ cửa sổ mở nếu mạng chậm, người dùng có thể F5 trong trình duyệt
                pass

            deadline = time.time() + max(60, int(timeout_seconds))
            while time.time() < deadline:
                if _cancel_event.is_set():
                    _set_state(
                        status="CANCELLED",
                        message="Đã hủy phiên đăng nhập WebView.",
                        finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    )
                    return

                # Kiểm tra nếu người dùng tự đóng toàn bộ cửa sổ trình duyệt
                open_pages = [pg for pg in context.pages if not pg.is_closed()]
                if not open_pages:
                    _set_state(
                        status="CANCELLED",
                        message="Cửa sổ đăng nhập đã được đóng trước khi lấy được Bearer Token.",
                        finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    )
                    return

                if not captured["token"]:
                    tok = scan_storage_for_token(context)
                    if tok:
                        try_capture_token(tok)

                if captured["token"]:
                    break

                # Cho Playwright xử lý event loop mượt mà
                try:
                    open_pages[0].wait_for_timeout(400)
                except Exception:
                    time.sleep(0.4)

            if not captured["token"]:
                _set_state(
                    status="ERROR",
                    message="Hết thời gian chờ đăng nhập (5 phút) mà chưa ghi nhận Bearer Token. Vui lòng thử lại!",
                    finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                )
                return

            _set_state(
                status="VERIFYING",
                message="Đã thu nhận Bearer Token! Đang kiểm tra kết nối tới Cổng Mua Sắm Công...",
            )

            # Thu thập cookies đi kèm từ context trình duyệt
            cookie_str = ""
            try:
                cookies = context.cookies([msc_matcher.DEFAULT_ORIGIN])
                cookie_str = "; ".join(f"{c['name']}={c['value']}" for c in cookies if c.get("name"))
            except Exception:
                pass

            sess, err = msc_matcher.build_bearer_session(
                bearer_token=captured["token"],
                cookie_str=cookie_str,
                url=msc_matcher.DEFAULT_ENDPOINT,
                max_age_hours=max_age_hours,
                auth_mode="webview",
            )
            if err or not sess:
                _set_state(
                    status="ERROR",
                    message=err or "Không thể khởi tạo phiên từ Bearer Token thu được.",
                    finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                )
                return

            test_res = msc_matcher.test_msc_connection(sess)
            if test_res.get("active"):
                msc_matcher.save_msc_session(sess)
                _set_state(
                    status="SUCCESS",
                    message=test_res.get("message") or "Đăng nhập Mua Sắm Công & cập nhật Bearer Token thành công!",
                    username=test_res.get("username", ""),
                    full_name=test_res.get("full_name", ""),
                    expires_at=test_res.get("expires_at", ""),
                    remaining_str=test_res.get("remaining_str", ""),
                    finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                )
            else:
                _set_state(
                    status="ERROR",
                    message=test_res.get("message") or "Đã lấy được Bearer Token nhưng kiểm tra kết nối thất bại.",
                    finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                )
    except Exception as e:
        _set_state(
            status="ERROR",
            message=f"Lỗi khi chạy cửa sổ WebView đăng nhập: {str(e)}",
            finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        )
    finally:
        if browser is not None:
            try:
                browser.close()
            except Exception:
                pass


def start_webview_login(max_age_hours: float = 0, timeout_seconds: int = 300) -> Dict[str, Any]:
    """Khởi chạy cửa sổ WebView đăng nhập trong luồng nền (nếu chưa có phiên đang chạy)."""
    global _worker_thread
    with _state_lock:
        if _worker_thread is not None and _worker_thread.is_alive() and _state["status"] in ("LAUNCHING", "WAITING_LOGIN", "VERIFYING"):
            return {
                "success": True,
                "already_running": True,
                **dict(_state),
            }
        _cancel_event.clear()
        _state.update({
            "status": "LAUNCHING",
            "message": "Đang mở cửa sổ đăng nhập Mua Sắm Công...",
            "started_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "finished_at": None,
            "max_age_hours": float(max_age_hours or 0),
        })
        _worker_thread = threading.Thread(
            target=_run_webview_worker,
            kwargs={"max_age_hours": float(max_age_hours or 0), "timeout_seconds": int(timeout_seconds)},
            daemon=True,
        )
        _worker_thread.start()
        return {"success": True, "already_running": False, **dict(_state)}


def cancel_webview_login() -> Dict[str, Any]:
    """Hủy và đóng cửa sổ WebView đang chờ đăng nhập."""
    _cancel_event.set()
    _set_state(
        status="CANCELLED",
        message="Đang đóng cửa sổ đăng nhập WebView...",
        finished_at=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    )
    return {"success": True, **get_webview_login_status()}
