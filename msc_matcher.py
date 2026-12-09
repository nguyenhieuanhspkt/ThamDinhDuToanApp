# -*- coding: utf-8 -*-
"""
msc_matcher.py - Module tích hợp Mạng Đấu Thầu Quốc Gia (Mua Sắm Công - muasamcong.mof.gov.vn)
Hỗ trợ xác thực Bearer Token (JWT) qua WebView hoặc dán trực tiếp, bóc tách cURL từ DevTools,
tra cứu đơn giá trúng thầu và lưu vết bằng chứng.
"""

import os
import re
import json
import base64
import time
import ssl
from datetime import datetime
from urllib.parse import urlparse

import requests
import urllib3
from requests.adapters import HTTPAdapter

urllib3.disable_warnings()


class MSCSSLAdapter(HTTPAdapter):
    """
    Adapter xử lý ciphers SSL legacy cho Cổng Mua Sắm Công (muasamcong.mof.gov.vn)
    Khắc phục triệt để lỗi SSL: DH_KEY_TOO_SMALL trên OpenSSL 3.0+ / Python 3.10+.
    """
    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        try:
            ctx.set_ciphers('DEFAULT@SECLEVEL=1')
        except Exception:
            try:
                ctx.set_ciphers('DEFAULT')
            except Exception:
                pass
        kwargs['ssl_context'] = ctx
        return super().init_poolmanager(*args, **kwargs)


def get_msc_requests_session():
    """Tạo requests Session với SSL Adapter tùy chỉnh cho Mua Sắm Công."""
    s = requests.Session()
    s.mount("https://", MSCSSLAdapter())
    return s


CONFIG_DIR = os.path.join(os.path.abspath(os.path.dirname(__file__)), "data", "config")
os.makedirs(CONFIG_DIR, exist_ok=True)
MSC_CONFIG_FILE = os.path.join(CONFIG_DIR, "muasamcong_session.json")

LEGACY_DOMAIN = "muasamcong.mpi.gov.vn"
CURRENT_DOMAIN = "muasamcong.mof.gov.vn"
DEFAULT_ORIGIN = f"https://{CURRENT_DOMAIN}"
DEFAULT_REFERER = f"{DEFAULT_ORIGIN}/epricefe/"
DEFAULT_ENDPOINT = f"{DEFAULT_ORIGIN}/api/unau/smartsearchPrc/es/search"
DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"


def _format_duration(seconds):
    """Định dạng số giây thành chuỗi dễ đọc (VD: 23h 45m hoặc 15 phút)."""
    sec = abs(int(seconds))
    hours = sec // 3600
    mins = (sec % 3600) // 60
    if hours >= 24:
        days = hours // 24
        rem_h = hours % 24
        return f"{days} ngày {rem_h}h {mins}m"
    if hours > 0:
        return f"{hours}h {mins}m"
    return f"{mins} phút"


def decode_jwt_info(token, max_age_hours=0):
    """
    Giải mã payload JWT (không cần thư viện ngoài) để kiểm tra thời hạn (exp)
    và thông tin tài khoản đăng nhập e-GP.
    """
    if not token or not isinstance(token, str):
        return {"valid": False, "is_expired": True, "error": "Chưa có Bearer Token"}

    raw = token.strip()
    if raw.lower().startswith("bearer "):
        raw = raw[7:].strip()

    parts = raw.split(".")
    if len(parts) != 3:
        return {"valid": False, "is_expired": True, "error": "Chuỗi Bearer Token không đúng định dạng JWT (3 phần)"}

    try:
        payload_b64 = parts[1]
        padding = "=" * (-len(payload_b64) % 4)
        payload_bytes = base64.urlsafe_b64decode(payload_b64 + padding)
        payload = json.loads(payload_bytes.decode("utf-8"))
    except Exception as e:
        return {"valid": False, "is_expired": True, "error": f"Không thể giải mã JWT: {e}"}

    now_ts = int(time.time())
    exp = payload.get("exp")
    iat = payload.get("iat")

    effective_exp = int(exp) if isinstance(exp, (int, float)) else None
    try:
        max_h = float(max_age_hours or 0)
    except Exception:
        max_h = 0.0

    if max_h > 0 and isinstance(iat, (int, float)):
        custom_exp = int(iat + max_h * 3600)
        if effective_exp is None or custom_exp < effective_exp:
            effective_exp = custom_exp

    if effective_exp is not None:
        remaining_seconds = effective_exp - now_ts
        is_expired = remaining_seconds <= 60  # Cảnh báo trước 60 giây
        expires_at = datetime.fromtimestamp(effective_exp).strftime("%Y-%m-%d %H:%M:%S")
        if remaining_seconds > 0:
            remaining_str = f"còn {_format_duration(remaining_seconds)}"
        else:
            remaining_str = f"đã hết hạn {_format_duration(remaining_seconds)} trước"
    else:
        remaining_seconds = 0
        is_expired = False
        expires_at = "Không xác định"
        remaining_str = ""

    issued_at = datetime.fromtimestamp(int(iat)).strftime("%Y-%m-%d %H:%M:%S") if isinstance(iat, (int, float)) else "N/A"
    username = payload.get("preferred_username") or payload.get("parent_user") or payload.get("sub") or ""
    full_name = payload.get("given_name") or payload.get("name") or ""
    org_code = payload.get("org_code") or payload.get("parent_user") or ""
    iss = payload.get("iss") or ""

    return {
        "valid": True,
        "token": raw,
        "exp": effective_exp,
        "jwt_exp": int(exp) if isinstance(exp, (int, float)) else None,
        "iat": int(iat) if isinstance(iat, (int, float)) else None,
        "issued_at": issued_at,
        "expires_at": expires_at,
        "remaining_seconds": remaining_seconds,
        "remaining_str": remaining_str,
        "is_expired": is_expired,
        "username": username,
        "full_name": full_name,
        "org_code": org_code,
        "iss": iss,
        "max_age_hours": max_h,
    }


def _normalize_domain_str(val):
    if isinstance(val, str) and LEGACY_DOMAIN in val:
        return val.replace(LEGACY_DOMAIN, CURRENT_DOMAIN)
    return val


def normalize_msc_session(session_data):
    """Chuẩn hóa session: đồng bộ domain mới mof.gov.vn và đồng bộ header Authorization."""
    if not session_data or not isinstance(session_data, dict):
        return None

    sess = dict(session_data)
    url = _normalize_domain_str(sess.get("url") or DEFAULT_ENDPOINT)
    sess["url"] = url

    headers = {}
    for k, v in (sess.get("headers") or {}).items():
        headers[k] = _normalize_domain_str(v)

    bearer = (sess.get("bearer_token") or "").strip()
    if not bearer:
        for k, v in headers.items():
            if k.lower() == "authorization" and isinstance(v, str) and v.strip().lower().startswith("bearer "):
                bearer = v.strip()[7:].strip()
                break

    if bearer.lower().startswith("bearer "):
        bearer = bearer[7:].strip()

    if bearer:
        sess["bearer_token"] = bearer
        for k in list(headers.keys()):
            if k.lower() == "authorization" and k != "Authorization":
                del headers[k]
        headers["Authorization"] = f"Bearer {bearer}"

    headers.setdefault("Accept", "application/json, text/plain, */*")
    headers.setdefault("Content-Type", "application/json")
    headers.setdefault("Origin", DEFAULT_ORIGIN)
    headers.setdefault("Referer", DEFAULT_REFERER)
    headers.setdefault("User-Agent", DEFAULT_USER_AGENT)
    sess["headers"] = headers

    return sess


def validate_session_auth(session_data):
    """
    Kiểm tra bắt buộc: mọi lượt tra cứu Mua Sắm Công phải đi qua tài khoản đã đăng nhập
    có Bearer Token (JWT) còn hiệu lực (không gửi request ẩn danh chưa đăng nhập).
    """
    sess = normalize_msc_session(session_data)
    if not sess:
        return False, "Chưa đăng nhập Mua Sắm Công. Vui lòng bấm 'Đăng nhập WebView (ID + Pass + OTP)' hoặc cập nhật Bearer Token!", None

    bearer = (sess.get("bearer_token") or "").strip()
    if not bearer:
        return False, "Phiên hiện tại chưa có Bearer Token xác thực đăng nhập. Vui lòng đăng nhập qua WebView (ID + Pass + OTP) hoặc dán Bearer Token!", None

    max_age_hours = sess.get("max_age_hours", 0)
    jwt_info = decode_jwt_info(bearer, max_age_hours=max_age_hours)
    if not jwt_info.get("valid"):
        return False, jwt_info.get("error") or "Bearer Token không hợp lệ.", jwt_info

    if jwt_info.get("is_expired"):
        return (
            False,
            f"Bearer Token đã hết hạn ({jwt_info.get('remaining_str')}, hạn lúc {jwt_info.get('expires_at')}). Vui lòng đăng nhập lại bằng ID, Mật khẩu và OTP để cấp Bearer mới!",
            jwt_info,
        )

    return True, "", jwt_info


def build_bearer_session(bearer_token, cookie_str="", url=None, max_age_hours=0, auth_mode="bearer"):
    """
    Khởi tạo session Mua Sắm Công chuẩn từ Bearer Token (lấy qua WebView hoặc dán trực tiếp).
    """
    if not bearer_token or not str(bearer_token).strip():
        return None, "Chuỗi Bearer Token trống"

    jwt_info = decode_jwt_info(bearer_token, max_age_hours=max_age_hours)
    if not jwt_info.get("valid"):
        return None, jwt_info.get("error", "Bearer Token không hợp lệ")

    if jwt_info.get("is_expired"):
        return None, f"Bearer Token này đã hết hạn ({jwt_info.get('remaining_str')}, hạn lúc {jwt_info.get('expires_at')}). Vui lòng lấy token mới!"

    clean_token = jwt_info["token"]
    target_url = _normalize_domain_str(url or DEFAULT_ENDPOINT)
    parsed = urlparse(target_url)
    origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else DEFAULT_ORIGIN

    headers = {
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
        "Authorization": f"Bearer {clean_token}",
        "Content-Type": "application/json",
        "Origin": origin,
        "Referer": f"{origin}/epricefe/",
        "User-Agent": DEFAULT_USER_AGENT,
    }
    if cookie_str and cookie_str.strip():
        headers["Cookie"] = cookie_str.strip()

    session_data = {
        "url": target_url,
        "auth_mode": auth_mode,
        "bearer_token": clean_token,
        "use_body_wrapper": "/smartsearchPrc/" in target_url or "/api/unau/" in target_url,
        "max_age_hours": float(max_age_hours or 0),
        "headers": headers,
        "cookie": cookie_str.strip() if cookie_str else "",
        "username": jwt_info.get("username", ""),
        "full_name": jwt_info.get("full_name", ""),
        "org_code": jwt_info.get("org_code", ""),
        "expires_at": jwt_info.get("expires_at", ""),
        "exp": jwt_info.get("exp"),
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    return session_data, None


def parse_curl_command(curl_str):
    """
    Bóc tách lệnh cURL (sao chép từ Chrome/Edge DevTools) thành URL, Headers, Bearer Token và Cookies.
    """
    if not curl_str:
        return None, "Chuỗi cURL trống"

    # Tìm URL
    url = DEFAULT_ENDPOINT
    url_match = re.search(r"--url\s+['\"]([^'\"]+)['\"]", curl_str)
    if not url_match:
        url_match = re.search(r"curl\s+(?:-[A-Za-z]+\s+)*['\"]([^'\"]+)['\"]", curl_str)
    if url_match:
        url = _normalize_domain_str(url_match.group(1))

    parsed = urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else DEFAULT_ORIGIN

    headers = {
        "Accept": "application/json, text/plain, */*",
        "Content-Type": "application/json",
        "Origin": origin,
        "Referer": f"{origin}/epricefe/",
        "User-Agent": DEFAULT_USER_AGENT,
    }

    # Bóc tách tất cả các header -H '...' hoặc -H "..." (hỗ trợ giá trị có dấu ngoặc kép bên trong)
    for match in re.finditer(r"-H\s+(?:'([^']+)'|\"([^\"]+)\")", curl_str):
        raw_header = match.group(1) or match.group(2) or ""
        if ":" not in raw_header:
            continue
        k, v = raw_header.split(":", 1)
        k, v = k.strip(), _normalize_domain_str(v.strip())
        if k.lower() != "cookie":
            headers[k] = v

    # Bóc tách Cookie từ -b '...' hoặc -H 'Cookie: ...'
    cookie_str = ""
    b_match = re.search(r"-b\s+(?:'([^']+)'|\"([^\"]+)\")", curl_str)
    if b_match:
        cookie_str = b_match.group(1) or b_match.group(2) or ""
    else:
        c_match = re.search(r"-H\s+(?:'Cookie:\s*([^']+)'|\"Cookie:\s*([^\"]+)\")", curl_str, re.IGNORECASE)
        if c_match:
            cookie_str = c_match.group(1) or c_match.group(2) or ""

    # Bóc tách Bearer Token từ header Authorization
    bearer_token = ""
    for k, v in headers.items():
        if k.lower() == "authorization" and v.lower().startswith("bearer "):
            bearer_token = v[7:].strip()
            break

    if not bearer_token and not cookie_str:
        return None, "Không tìm thấy Authorization Bearer Token hoặc Cookie trong lệnh cURL"

    if not bearer_token:
        return None, "Chuỗi cURL chưa có Authorization: Bearer Token (bạn cần đăng nhập Mua Sắm Công trước khi Copy as cURL)"

    jwt_info = decode_jwt_info(bearer_token)
    if not jwt_info.get("valid"):
        return None, jwt_info.get("error", "Bearer Token trong cURL không hợp lệ")
    if jwt_info.get("is_expired"):
        return None, f"Bearer Token trong cURL đã hết hạn ({jwt_info.get('remaining_str')}). Vui lòng lấy mới!"

    if cookie_str:
        headers["Cookie"] = cookie_str

    use_body_wrapper = (
        "/smartsearchPrc/" in url
        or "/api/unau/" in url
        or '"body"' in curl_str
    )

    session_data = {
        "url": url,
        "auth_mode": "curl",
        "bearer_token": bearer_token,
        "use_body_wrapper": use_body_wrapper,
        "max_age_hours": 0,
        "headers": headers,
        "cookie": cookie_str,
        "username": jwt_info.get("username", ""),
        "full_name": jwt_info.get("full_name", ""),
        "org_code": jwt_info.get("org_code", ""),
        "expires_at": jwt_info.get("expires_at", ""),
        "exp": jwt_info.get("exp"),
        "raw_curl": curl_str,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }

    return session_data, None


def save_msc_session(session_data):
    """Lưu session Mua Sắm Công vào file cấu hình kèm mốc thời gian."""
    sess = normalize_msc_session(session_data) or dict(session_data)
    sess["created_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(MSC_CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(sess, f, ensure_ascii=False, indent=2)


def load_msc_session():
    """Đọc session Mua Sắm Công từ file cấu hình."""
    if os.path.exists(MSC_CONFIG_FILE):
        try:
            with open(MSC_CONFIG_FILE, "r", encoding="utf-8") as f:
                return normalize_msc_session(json.load(f))
        except Exception:
            pass
    return None


def update_session_max_age(max_age_hours):
    """Cập nhật ngưỡng thời gian yêu cầu đăng nhập lại (giờ; 0 = dùng đúng hạn exp của JWT)."""
    sess = load_msc_session()
    if not sess:
        return False
    try:
        sess["max_age_hours"] = max(0.0, float(max_age_hours or 0))
    except Exception:
        sess["max_age_hours"] = 0.0
    with open(MSC_CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(sess, f, ensure_ascii=False, indent=2)
    return True


def _build_search_payload(sess, query_list):
    """Tạo payload đúng định dạng cho API mới ({"body": [...]}) hoặc API cũ ([...])."""
    url = (sess or {}).get("url", DEFAULT_ENDPOINT)
    use_wrapper = bool((sess or {}).get("use_body_wrapper")) or ("/smartsearchPrc/" in url) or ("/api/unau/" in url)
    if use_wrapper:
        return {"body": query_list}
    return query_list


def _extract_page_info(resp_json):
    """Đọc cấu trúc phân trang cho cả response cũ (page) và response mới (body.page)."""
    if not isinstance(resp_json, dict):
        return {}
    if isinstance(resp_json.get("body"), dict) and "page" in resp_json["body"]:
        return resp_json["body"].get("page", {})
    return resp_json.get("page", {})


def test_msc_connection(session_data=None):
    """Kiểm tra Bearer Token đăng nhập Mua Sắm Công còn hiệu lực và kết nối 200 OK hay không."""
    sess = normalize_msc_session(session_data) if session_data is not None else load_msc_session()
    if not sess:
        return {
            "active": False,
            "need_login": True,
            "auth_expired": True,
            "message": "Chưa đăng nhập Mua Sắm Công. Bấm 'Đăng nhập WebView (ID + Pass + OTP)' hoặc cập nhật Bearer Token.",
            "created_at": "N/A",
            "age_str": "",
            "username": "",
            "full_name": "",
            "expires_at": "N/A",
            "remaining_str": "",
            "max_age_hours": 0,
        }

    created_at = sess.get("created_at") or "N/A"
    age_str = ""
    if created_at != "N/A":
        try:
            dt = datetime.strptime(created_at, "%Y-%m-%d %H:%M:%S")
            diff_min = int((datetime.now() - dt).total_seconds() / 60)
            if diff_min < 60:
                age_str = f"({diff_min} phút trước)"
            else:
                age_str = f"({diff_min // 60}h{diff_min % 60}m trước)"
        except Exception:
            pass

    ok_auth, auth_err, jwt_info = validate_session_auth(sess)
    base_meta = {
        "created_at": created_at,
        "age_str": age_str,
        "auth_mode": sess.get("auth_mode", "curl"),
        "max_age_hours": sess.get("max_age_hours", 0),
        "username": (jwt_info or {}).get("username") or sess.get("username") or "",
        "full_name": (jwt_info or {}).get("full_name") or sess.get("full_name") or "",
        "org_code": (jwt_info or {}).get("org_code") or sess.get("org_code") or "",
        "expires_at": (jwt_info or {}).get("expires_at") or sess.get("expires_at") or "N/A",
        "remaining_seconds": (jwt_info or {}).get("remaining_seconds", 0),
        "remaining_str": (jwt_info or {}).get("remaining_str", ""),
    }

    if not ok_auth:
        return {
            **base_meta,
            "active": False,
            "need_login": True,
            "auth_expired": True,
            "message": auth_err,
        }

    url = sess.get("url", DEFAULT_ENDPOINT)
    headers = sess.get("headers", {})

    query_list = [{
        "pageSize": 1,
        "pageNumber": 0,
        "query": [{
            "index": "es-smart-pricing",
            "keyWord": "test",
            "keyWordNotMatch": "",
            "matchType": "all-1",
            "matchFields": ["danh_muc_hang_hoa"],
            "filters": [
                {"fieldName": "type", "searchType": "in", "fieldValues": ["HANG_HOA"]},
                {"fieldName": "tab", "searchType": "in", "fieldValues": ["HANG_HOA"]}
            ]
        }]
    }]
    test_payload = _build_search_payload(sess, query_list)

    try:
        s = get_msc_requests_session()
        resp = s.post(url, headers=headers, json=test_payload, timeout=25, verify=False)
        if resp.status_code == 200:
            user_label = base_meta["username"] or "tài khoản e-GP"
            rem = f" ({base_meta['remaining_str']})" if base_meta["remaining_str"] else ""
            return {
                **base_meta,
                "active": True,
                "need_login": False,
                "auth_expired": False,
                "message": f"Đã xác thực {user_label}{rem} - Kết nối Mua Sắm Công hoạt động tốt (200 OK)"
            }
        elif resp.status_code in (401, 403):
            return {
                **base_meta,
                "active": False,
                "need_login": True,
                "auth_expired": True,
                "message": f"Bearer Token bị từ chối hoặc đã hết hạn (Mã lỗi {resp.status_code}). Vui lòng đăng nhập lại bằng ID, Mật khẩu và OTP!"
            }
        else:
            return {
                **base_meta,
                "active": False,
                "need_login": False,
                "auth_expired": False,
                "message": f"Máy chủ phản hồi mã lỗi {resp.status_code}"
            }
    except Exception as e:
        return {
            **base_meta,
            "active": False,
            "need_login": False,
            "auth_expired": False,
            "message": f"Lỗi kết nối: {str(e)}"
        }


def search_muasamcong(keyword, page_number=0, page_size=20):
    """
    Tra cứu đơn giá trúng thầu vật tư trên Mạng Đấu Thầu Quốc Gia e-GP có phân trang.
    BẮT BUỘC có Bearer Token hợp lệ, còn hạn từ phiên đăng nhập người dùng.
    """
    if not keyword or not keyword.strip():
        return {"success": False, "message": "Từ khóa trống", "items": [], "total": 0, "page_number": 0, "page_size": page_size, "total_pages": 0}

    sess = load_msc_session()
    ok_auth, auth_err, jwt_info = validate_session_auth(sess)
    if not ok_auth:
        return {
            "success": False,
            "need_login": True,
            "auth_expired": True,
            "status_code": 401,
            "message": auth_err,
            "items": [],
            "total": 0,
            "page_number": page_number,
            "page_size": page_size,
            "total_pages": 0,
        }

    url = sess.get("url", DEFAULT_ENDPOINT)
    headers = sess.get("headers", {})

    query_list = [{
        "pageSize": page_size,
        "pageNumber": page_number,
        "query": [{
            "index": "es-smart-pricing",
            "keyWord": keyword.strip(),
            "keyWordNotMatch": "",
            "matchType": "all-1",
            "matchFields": [
                "danh_muc_hang_hoa",
                "ma_hs",
                "xuat_xu",
                "ma_tbmt",
                "ky_ma_hieu",
                "nhan_hieu",
                "hang_san_xuat"
            ],
            "filters": [
                {"fieldName": "type", "searchType": "in", "fieldValues": ["HANG_HOA"]},
                {"fieldName": "tab", "searchType": "in", "fieldValues": ["HANG_HOA"]}
            ]
        }]
    }]
    payload = _build_search_payload(sess, query_list)

    try:
        s = get_msc_requests_session()
        resp = s.post(url, headers=headers, json=payload, timeout=20, verify=False)
        if resp.status_code != 200:
            is_auth_err = resp.status_code in (401, 403)
            return {
                "success": False,
                "need_login": is_auth_err,
                "auth_expired": is_auth_err,
                "status_code": resp.status_code,
                "message": (
                    f"Phiên đăng nhập Mua Sắm Công hết hạn (Mã lỗi {resp.status_code}). Vui lòng đăng nhập lại bằng ID, Mật khẩu và OTP!"
                    if is_auth_err
                    else f"Cổng Mua Sắm Công trả về mã lỗi {resp.status_code}. Vui lòng kiểm tra kết nối hoặc cập nhật Bearer mới!"
                ),
                "items": [],
                "total": 0,
                "page_number": page_number,
                "page_size": page_size,
                "total_pages": 0
            }

        data = resp.json()
        page_info = _extract_page_info(data)
        raw_items = page_info.get("content", [])
        total = page_info.get("totalElements", 0)
        total_pages = page_info.get("totalPages", 1)

        cleaned_items = []

        def build_smart_spec(it):
            parts = []
            cau_hinh = (it.get("cauHinh") or it.get("tenDacTinhKyThuat") or it.get("thongSoKyThuat") or it.get("moTa") or it.get("moTaChiTiet") or "").strip().replace('_x000D_', '')
            if cau_hinh:
                parts.append(cau_hinh)

            xuat_xu = (it.get("xuatXu") or "").strip().replace('_x000D_', '')
            if len(xuat_xu) > 25 and xuat_xu.lower() not in cau_hinh.lower():
                parts.append(xuat_xu)

            ky_ma_hieu = (it.get("kyMaHieu") or "").strip().replace('_x000D_', '')
            if ky_ma_hieu and ky_ma_hieu.lower() not in (cau_hinh + " " + xuat_xu).lower():
                parts.append(f"Model/Mã hiệu: {ky_ma_hieu}")

            nam_sx = (it.get("namSanXuat") or "").strip().replace('_x000D_', '')
            if nam_sx:
                parts.append(f"Năm SX: {nam_sx}")

            return " | ".join(parts).replace("\r\n", " ").replace("\n", " ")

        for it in raw_items:
            price = float(it.get("donGiaDuThau") or 0.0)
            pre_tax_price = round(price / 1.08) if price > 0 else 0.0
            ben_moi_thau = (
                it.get("tenCdtBmt") or
                it.get("tenBenMoiThau") or
                it.get("benMoiThau") or
                it.get("tenChuDauTu") or
                it.get("chuDauTu") or
                it.get("toChucDangTin") or
                ""
            ).strip().replace('_x000D_', '')

            winning_raw = it.get("winningName")
            nha_thau_trung = ""
            if isinstance(winning_raw, list) and len(winning_raw) > 0:
                nha_thau_trung = str(winning_raw[0]).strip().replace('_x000D_', '')
            elif isinstance(winning_raw, str):
                nha_thau_trung = winning_raw.strip().replace('_x000D_', '')

            ngay_trung = (it.get("ngayDangTaiKqlcnt") or "").split("T")[0]
            so_quyet_dinh = (it.get("soQuyetDinh") or "").strip().replace('_x000D_', '')
            hang_sx = (it.get("hangSanXuat") or it.get("nhanHieu") or "").strip().replace('_x000D_', '')

            cleaned_items.append({
                "id": it.get("id"),
                "ma_tbmt": it.get("maTbmt", ""),
                "danh_muc": (it.get("danhMucHangHoa") or "").strip().replace('_x000D_', ''),
                "dvt": it.get("donViTinh", ""),
                "so_luong": float(it.get("khoiLuongDouble") or 1.0),
                "don_gia": pre_tax_price,
                "don_gia_truoc_thue": pre_tax_price,
                "don_gia_goc_egp": price,
                "xuat_xu": (it.get("xuatXu") or "").strip().replace('_x000D_', ''),
                "hang_sx": hang_sx,
                "ben_moi_thau": ben_moi_thau,
                "nha_thau_trung": nha_thau_trung,
                "thong_so_kt": build_smart_spec(it),
                "ngay_trung": ngay_trung,
                "so_quyet_dinh": so_quyet_dinh
            })

        return {
            "success": True,
            "keyword": keyword,
            "total": total,
            "page_number": page_number,
            "page_size": page_size,
            "total_pages": total_pages,
            "items": cleaned_items
        }
    except Exception as e:
        return {"success": False, "message": f"Lỗi gọi API: {str(e)}", "items": [], "total": 0, "page_number": page_number, "page_size": page_size, "total_pages": 0}


def analyze_msc_comparison(item, msc_results):
    """
    So sánh đơn giá trình của mục với kết quả Mua Sắm Công và sinh báo cáo bằng chứng kèm mốc thời gian và phân trang.
    Đơn giá so sánh được quy đổi trước thuế VAT 8% (chia 1.08).
    """
    dg_trinh = float(item.get("don_gia_trinh") or 0.0)
    items = msc_results.get("items", [])
    keyword = msc_results.get("keyword", "")
    total = msc_results.get("total", len(items))
    page_number = msc_results.get("page_number", 0)
    page_size = msc_results.get("page_size", 20)
    total_pages = msc_results.get("total_pages", 1)
    thoi_gian_tra_cuu = datetime.now().strftime("%H:%M ngày %d/%m/%Y")

    if not items:
        return {
            "has_data": False,
            "keyword": keyword,
            "total": total,
            "page_number": page_number,
            "page_size": page_size,
            "total_pages": total_pages,
            "thoi_gian_tra_cuu": thoi_gian_tra_cuu,
            "summary_text": f"Đã tra cứu từ khóa [{keyword}] trên Mạng Đấu thầu Quốc gia (muasamcong.mof.gov.vn) lúc {thoi_gian_tra_cuu} nhưng chưa ghi nhận kết quả trúng thầu tương tự."
        }

    valid_prices = [it for it in items if it.get("don_gia", 0) > 0]
    if not valid_prices:
        return {
            "has_data": False,
            "keyword": keyword,
            "total": total,
            "page_number": page_number,
            "page_size": page_size,
            "total_pages": total_pages,
            "thoi_gian_tra_cuu": thoi_gian_tra_cuu,
            "summary_text": f"Đã tra cứu từ khóa [{keyword}] trên Mạng Đấu thầu Quốc gia (muasamcong.mof.gov.vn) lúc {thoi_gian_tra_cuu} nhưng không có đơn giá dự thầu hợp lệ."
        }

    valid_prices.sort(key=lambda x: x["don_gia"])
    min_msc = valid_prices[0]
    min_price = min_msc["don_gia"]
    raw_min_price = min_msc.get("don_gia_goc_egp", min_price)

    diff_amt = dg_trinh - min_price
    diff_pct = ((dg_trinh - min_price) / min_price * 100) if min_price > 0 else 0.0

    if diff_amt <= 0:
        summary_text = (
            f"Đã tra cứu từ khóa [{keyword}] trên Mạng Đấu thầu Quốc gia (muasamcong.mof.gov.vn) lúc {thoi_gian_tra_cuu}; "
            f"ghi nhận mức giá trúng thầu tham chiếu quy đổi trước thuế VAT 8% là {min_price:,.0f} đ "
            f"(giá gốc e-GP gồm VAT: {raw_min_price:,.0f} đ, Mã TBMT: {min_msc['ma_tbmt']}). "
            f"Đơn giá trình ({dg_trinh:,.0f} đ) thấp hơn hoặc tương đương giá trúng thầu công khai trên toàn quốc."
        )
    else:
        summary_text = (
            f"Đã tra cứu từ khóa [{keyword}] trên Mạng Đấu thầu Quốc gia (muasamcong.mof.gov.vn) lúc {thoi_gian_tra_cuu}; "
            f"ghi nhận đơn giá trúng thầu tham chiếu quy đổi trước thuế VAT 8% là {min_price:,.0f} đ "
            f"(giá gốc e-GP gồm VAT: {raw_min_price:,.0f} đ, Mã TBMT: {min_msc['ma_tbmt']}). "
            f"Đơn giá trình ({dg_trinh:,.0f} đ) hiện cao hơn {diff_pct:.1f}% (+{diff_amt:,.0f} đ). "
            f"Tổ Thẩm định đề nghị xem xét tham chiếu giá Mua sắm công để tối ưu chi phí."
        )

    return {
        "has_data": True,
        "keyword": keyword,
        "total": total,
        "page_number": page_number,
        "page_size": page_size,
        "total_pages": total_pages,
        "thoi_gian_tra_cuu": thoi_gian_tra_cuu,
        "min_price": min_price,
        "don_gia_truoc_thue": min_price,
        "don_gia_goc_egp": raw_min_price,
        "selected_record": min_msc,
        "min_msc": min_msc,
        "diff_amt": diff_amt,
        "diff_pct": diff_pct,
        "summary_text": summary_text,
        "items": items
    }
