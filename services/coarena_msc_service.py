# -*- coding: utf-8 -*-
"""
services/coarena_msc_service.py
Dịch vụ AI CoArena chuyên biệt cho quy trình tra cứu Mua Sắm Công (e-GP) có kiểm soát từng vật tư:
- Bước 1: Tách từ khóa đặc thù từ tên gọi, quy cách kỹ thuật, đơn vị tính của vật tư.
- Bước 2: Sau khi người dùng chủ động bấm "Tra MSC", phân tích danh sách kết quả trả về
          và đề xuất lựa chọn tối ưu nhất kèm giải thích kỹ thuật & kiểm tra đơn vị tính.

Bảo mật: API key được đọc động lúc chạy từ file Word cấu hình bên ngoài repo (hoặc biến môi trường),
tuyệt đối không hardcode key trong mã nguồn Git.
"""

import json
import os
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any, Dict, List, Optional, Tuple

import requests

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COARENA_CONFIG_FILE = os.path.join(BASE_DIR, "data", "config", "coarena_config.json")
DEFAULT_KEY_DOCX_PATH = r"D:\onedrive_hieuna\OneDrive - EVN\Code\key - coareana.docx"
DEFAULT_BASE_URL = "https://coarena.ai/api/v1"
DEFAULT_MODEL = "gemini-3-8-flash"
FALLBACK_MODELS = [
    "gemini-3-8-flash",
    "deepseek-v4-1-flash-1017",
    "ministral-3-14b",
]


def _read_key_from_docx(docx_path: str) -> Tuple[str, Optional[str]]:
    """Đọc API key bắt đầu bằng 'coa_' từ file .docx bằng thư viện chuẩn (zipfile + xml)."""
    if not docx_path or not os.path.exists(docx_path):
        return "", f"Không tìm thấy file key CoArena tại: {docx_path}"

    try:
        with zipfile.ZipFile(docx_path) as zf:
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        lines = []
        for para in root.findall(".//w:p", ns):
            text = "".join(t.text or "" for t in para.findall(".//w:t", ns)).strip()
            if text:
                lines.append(text)

        # Ưu tiên chuỗi bắt đầu bằng coa_
        for ln in lines:
            m = re.search(r"(coa_[A-Za-z0-9_\-]{16,})", ln)
            if m:
                return m.group(1).strip(), None

        # Dự phòng nếu dòng đầu tiên là chuỗi token
        if lines and len(lines[0]) >= 20 and " " not in lines[0]:
            return lines[0].strip(), None

        return "", "Không tìm thấy chuỗi API Key (coa_...) trong file Word cấu hình."
    except Exception as e:
        return "", f"Lỗi đọc file Word key CoArena: {str(e)}"


def load_coarena_config() -> Dict[str, Any]:
    """Nạp cấu hình CoArena (API key đọc từ env / config / file .docx)."""
    cfg = {
        "api_key": os.environ.get("COARENA_API_KEY", "").strip(),
        "base_url": os.environ.get("COARENA_BASE_URL", DEFAULT_BASE_URL).strip().rstrip("/"),
        "model": os.environ.get("COARENA_MODEL", DEFAULT_MODEL).strip(),
        "key_docx_path": os.environ.get("COARENA_KEY_DOCX", DEFAULT_KEY_DOCX_PATH).strip(),
        "source": "env" if os.environ.get("COARENA_API_KEY") else "",
        "error": None,
    }

    if os.path.exists(COARENA_CONFIG_FILE):
        try:
            with open(COARENA_CONFIG_FILE, "r", encoding="utf-8") as f:
                user_cfg = json.load(f)
            if isinstance(user_cfg, dict):
                if user_cfg.get("base_url"):
                    cfg["base_url"] = str(user_cfg["base_url"]).strip().rstrip("/")
                if user_cfg.get("model"):
                    cfg["model"] = str(user_cfg["model"]).strip()
                if user_cfg.get("key_docx_path"):
                    cfg["key_docx_path"] = str(user_cfg["key_docx_path"]).strip()
                if not cfg["api_key"] and user_cfg.get("api_key"):
                    cfg["api_key"] = str(user_cfg["api_key"]).strip()
                    cfg["source"] = "config"
        except Exception:
            pass

    if not cfg["api_key"]:
        key_val, err = _read_key_from_docx(cfg["key_docx_path"])
        if key_val:
            cfg["api_key"] = key_val
            cfg["source"] = "docx"
        else:
            cfg["error"] = err

    return cfg


def get_coarena_status() -> Dict[str, Any]:
    """Trả về trạng thái cấu hình CoArena an toàn (không bao giờ lộ raw API key)."""
    cfg = load_coarena_config()
    key = cfg.get("api_key") or ""
    masked = f"{key[:6]}...{key[-4:]}" if len(key) >= 12 else ("Đã cấu hình" if key else "")
    return {
        "ready": bool(key),
        "source": cfg.get("source") or "none",
        "key_masked": masked,
        "key_docx_path": cfg.get("key_docx_path"),
        "docx_exists": os.path.exists(cfg.get("key_docx_path") or ""),
        "base_url": cfg.get("base_url"),
        "model": cfg.get("model") or DEFAULT_MODEL,
        "available_models": FALLBACK_MODELS,
        "message": (
            f"CoArena sẵn sàng ({cfg.get('model')}, key {masked})"
            if key
            else (cfg.get("error") or "Chưa tìm thấy API Key CoArena")
        ),
    }


def _extract_json_object(raw_text: str) -> Optional[Dict[str, Any]]:
    """Trích xuất JSON object từ chuỗi phản hồi LLM (xử lý markdown ```json ... ```)."""
    if not raw_text:
        return None
    cleaned = raw_text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", cleaned, re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            cleaned = cleaned[start : end + 1]

    try:
        obj = json.loads(cleaned)
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _call_coarena_json(
    system_prompt: str,
    user_prompt: str,
    model: Optional[str] = None,
    timeout: int = 35,
) -> Tuple[Optional[Dict[str, Any]], str, Optional[str]]:
    """
    Gọi CoArena Chat Completions (OpenAI-compatible) và trả về (parsed_json, model_used, error).
    Tự động thử model dự phòng nếu model chính tạm lỗi.
    """
    cfg = load_coarena_config()
    api_key = cfg.get("api_key")
    if not api_key:
        return None, "", cfg.get("error") or "Không tìm thấy API key CoArena"

    base_url = cfg.get("base_url") or DEFAULT_BASE_URL
    preferred = (model or cfg.get("model") or DEFAULT_MODEL).strip()
    candidate_models = [preferred] + [m for m in FALLBACK_MODELS if m != preferred]

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    last_err = "Không nhận được phản hồi từ CoArena"
    for mdl in candidate_models:
        try:
            resp = requests.post(
                f"{base_url}/chat/completions",
                headers=headers,
                json={
                    "model": mdl,
                    "temperature": 0.1,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
                timeout=timeout,
            )
            if resp.status_code != 200:
                last_err = f"CoArena ({mdl}) trả về HTTP {resp.status_code}: {resp.text[:220]}"
                continue

            data = resp.json()
            content = (
                data.get("choices", [{}])[0]
                .get("message", {})
                .get("content", "")
            )
            parsed = _extract_json_object(content)
            if parsed is not None:
                return parsed, mdl, None
            last_err = f"CoArena ({mdl}) trả về định dạng không phải JSON hợp lệ"
        except Exception as e:
            last_err = f"Lỗi kết nối CoArena ({mdl}): {str(e)}"

    return None, preferred, last_err


def extract_msc_keyword(item: Dict[str, Any], model: Optional[str] = None) -> Dict[str, Any]:
    """
    AI Lần 1 (CoArena): Phân tích tên gọi, quy cách kỹ thuật, đơn vị tính của 1 vật tư
    để tách ra từ khóa đặc thù tối ưu nhất cho bộ tìm kiếm Mua Sắm Công (matchType: all-1).
    """
    ten_vt = str(item.get("ten_vt") or "").strip()
    thong_so = str(item.get("thong_so_kt") or "").strip()
    part_no = str(item.get("part_no") or "").strip()
    dvt = str(item.get("dvt") or "").strip()
    hang_sx = str(item.get("hang_sx") or "").strip()
    xuat_xu = str(item.get("xuat_xu") or "").strip()

    if not ten_vt and not thong_so:
        return {"success": False, "message": "Vật tư chưa có tên hoặc quy cách kỹ thuật để tách từ khóa."}

    system_prompt = (
        "Bạn là chuyên gia thẩm định giá vật tư kỹ thuật công nghiệp (nhà máy nhiệt điện / điện lực EVN) "
        "chuyên tra cứu giá trúng thầu trên Cổng Mua Sắm Công Quốc gia (muasamcong.mof.gov.vn). "
        "Cơ chế tìm kiếm của Mua Sắm Công là khớp TẤT CẢ các từ trong chuỗi từ khóa (AND logic). "
        "Nếu từ khóa quá dài, chứa đơn vị tính, chứa từ thừa ('cung cấp', 'lắp đặt', 'dùng cho', 'tổ máy'...) "
        "hoặc ký tự đặc biệt thì hệ thống sẽ trả về 0 kết quả.\n"
        "Hãy phân tích tên gọi, quy cách kỹ thuật và đơn vị tính của vật tư để rút ra:\n"
        "1. primary_keyword: 1 từ khóa đặc thù NGẮN GỌN nhất (thường 1-4 từ, ưu tiên mã model/part no đặc trưng "
        "hoặc tên thiết bị cốt lõi + thông số định danh như kích thước/điện áp/hãng) có xác suất tìm thấy đúng hàng cao nhất.\n"
        "2. alternative_keywords: 3 từ khóa thay thế theo cấp độ từ hẹp đến rộng (VD: chỉ mã model, tên lõi + hãng, tên lõi tiếng Việt/Anh).\n"
        "3. detected_brand: Hãng sản xuất nhận diện được (hoặc chuỗi rỗng).\n"
        "4. detected_model: Mã hiệu / Model / Quy cách cốt lõi nhận diện được (hoặc chuỗi rỗng).\n"
        "5. unit_note: Lưu ý ngắn gọn về đơn vị tính cần đối chiếu khi so giá.\n"
        "6. reasoning: Giải thích ngắn gọn 1-2 câu bằng tiếng Việt vì sao chọn từ khóa này.\n"
        "CHỈ TRẢ VỀ DUY NHẤT 1 JSON OBJECT HỢP LỆ, không kèm văn bản thừa."
    )

    user_prompt = (
        f"Phân tích vật tư sau để tách từ khóa tra cứu trên Mua Sắm Công:\n"
        f"- Tên gọi vật tư: {ten_vt}\n"
        f"- Quy cách / Thông số kỹ thuật: {thong_so or '(không ghi riêng)'}\n"
        f"- Mã hiệu / Part No: {part_no or '(không có)'}\n"
        f"- Đơn vị tính: {dvt or '(chưa rõ)'}\n"
        f"- Hãng SX / Xuất xứ: {' / '.join(x for x in [hang_sx, xuat_xu] if x) or '(chưa rõ)'}\n\n"
        "Trả về JSON theo đúng schema:\n"
        '{"primary_keyword": "...", "alternative_keywords": ["...", "...", "..."], '
        '"detected_brand": "...", "detected_model": "...", "unit_note": "...", "reasoning": "..."}'
    )

    parsed, model_used, err = _call_coarena_json(system_prompt, user_prompt, model=model)
    if err or not parsed:
        return {"success": False, "message": err or "Không tách được từ khóa bằng CoArena"}

    primary_kw = str(parsed.get("primary_keyword") or "").strip()
    alts_raw = parsed.get("alternative_keywords") or []
    alts: List[str] = []
    if isinstance(alts_raw, list):
        for kw in alts_raw:
            s = str(kw or "").strip()
            if s and s.lower() != primary_kw.lower() and s not in alts:
                alts.append(s)

    if not primary_kw and alts:
        primary_kw = alts.pop(0)

    return {
        "success": True,
        "model_used": model_used,
        "primary_keyword": primary_kw,
        "alternative_keywords": alts[:4],
        "detected_brand": str(parsed.get("detected_brand") or "").strip(),
        "detected_model": str(parsed.get("detected_model") or "").strip(),
        "unit_note": str(parsed.get("unit_note") or "").strip(),
        "reasoning": str(parsed.get("reasoning") or "").strip(),
    }


def select_best_msc_match(
    item: Dict[str, Any],
    candidates: List[Dict[str, Any]],
    keyword_used: str = "",
    model: Optional[str] = None,
) -> Dict[str, Any]:
    """
    AI Lần 2 (CoArena): Đánh giá danh sách kết quả trả về từ Cổng Mua Sắm Công
    và đề xuất lựa chọn tối ưu nhất cho vật tư đang tra cứu.
    """
    if not candidates:
        return {
            "success": False,
            "message": "Danh sách kết quả Mua Sắm Công trống — hãy bấm 'Tra MSC' với từ khóa phù hợp trước.",
        }

    ten_vt = str(item.get("ten_vt") or "").strip()
    thong_so = str(item.get("thong_so_kt") or "").strip()
    dvt = str(item.get("dvt") or "").strip()
    so_luong = float(item.get("so_luong") or 1)
    dg_trinh = float(item.get("don_gia_trinh") or 0)
    hang_sx = str(item.get("hang_sx") or "").strip()
    xuat_xu = str(item.get("xuat_xu") or "").strip()

    # Tối đa 25 ứng viên để giữ prompt gọn, nhanh và chính xác
    sliced = candidates[:25]
    compact_candidates = []
    for idx, c in enumerate(sliced):
        compact_candidates.append({
            "index": idx,
            "danh_muc": str(c.get("danh_muc") or "")[:160],
            "thong_so_kt": str(c.get("thong_so_kt") or "")[:220],
            "dvt": str(c.get("dvt") or ""),
            "hang_sx": str(c.get("hang_sx") or ""),
            "xuat_xu": str(c.get("xuat_xu") or ""),
            "don_gia_goc_egp": float(c.get("don_gia_goc_egp") or 0),
            "don_gia_truoc_thue": float(c.get("don_gia_truoc_thue") or c.get("don_gia") or 0),
            "ngay_trung": str(c.get("ngay_trung") or ""),
            "ma_tbmt": str(c.get("ma_tbmt") or ""),
            "ben_moi_thau": str(c.get("ben_moi_thau") or "")[:100],
        })

    system_prompt = (
        "Bạn là chuyên gia thẩm định giá vật tư kỹ thuật EVN. Nhiệm vụ của bạn là đối chiếu 1 vật tư dự toán "
        "với danh sách kết quả trúng thầu từ Cổng Mua Sắm Công (e-GP) để chọn ra 1 phương án TỐI ƯU và CHÍNH XÁC nhất.\n"
        "Nguyên tắc đánh giá bắt buộc:\n"
        "1. Ưu tiên TUYỆT ĐỐI sự tương đồng về bản chất kỹ thuật, model/mã hiệu, kích cỡ, vật liệu, hãng sản xuất. "
        "KHÔNG chọn bừa dòng giá rẻ nhất nếu nó là vật tư khác loại, khác kích cỡ hoặc chỉ là linh kiện nhỏ.\n"
        "2. Kiểm tra chặt chẽ Đơn vị tính (ĐVT): cảnh báo rõ nếu dự toán là 'Bộ/Hệ thống' mà kết quả MSC là 'Cái/Mét/Kg' hoặc ngược lại.\n"
        "3. Ưu tiên kết quả trúng thầu gần đây (trong vòng 12 tháng trở lại) hơn kết quả quá cũ.\n"
        "4. So sánh đơn giá trình với 'don_gia_truoc_thue' (đơn giá e-GP đã quy đổi trước VAT 8%).\n"
        "5. Nếu KHÔNG có bản ghi nào trong danh sách thực sự tương đồng với vật tư cần tra, hãy đặt "
        "recommended_index = null, confidence = 'NONE', decision_recommendation = 'KEEP_PROPOSED' và giải thích rõ.\n"
        "CHỈ TRẢ VỀ DUY NHẤT 1 JSON OBJECT HỢP LỆ."
    )

    user_prompt = (
        f"VẬT TƯ CẦN THẨM ĐỊNH:\n"
        f"- Tên gọi: {ten_vt}\n"
        f"- Quy cách / Thông số KT: {thong_so or '(không có)'}\n"
        f"- Đơn vị tính: {dvt or '(chưa rõ)'} | Số lượng: {so_luong}\n"
        f"- Hãng SX / Xuất xứ: {' / '.join(x for x in [hang_sx, xuat_xu] if x) or '(chưa rõ)'}\n"
        f"- Đơn giá trình (trước thuế): {dg_trinh:,.0f} VNĐ\n"
        f"- Từ khóa vừa tra MSC: {keyword_used}\n\n"
        f"DANH SÁCH KẾT QUẢ TỪ CỔNG MUA SẮM CÔNG ({len(compact_candidates)} bản ghi):\n"
        f"{json.dumps(compact_candidates, ensure_ascii=False)}\n\n"
        "Hãy đánh giá và trả về JSON theo đúng schema:\n"
        "{\n"
        '  "recommended_index": 0,\n'
        '  "confidence": "HIGH | MEDIUM | LOW | NONE",\n'
        '  "match_score": 85,\n'
        '  "unit_compatible": true,\n'
        '  "spec_comparison": "So sánh chi tiết quy cách giữa vật tư dự toán và bản ghi được chọn",\n'
        '  "price_assessment": "Đánh giá chênh lệch giữa đơn giá trình và đơn giá trước thuế MSC",\n'
        '  "decision_recommendation": "APPLY_MSC | KEEP_PROPOSED | NEED_MANUAL_REVIEW",\n'
        '  "top_candidates": [{"index": 0, "score": 85, "reason": "Lý do ngắn gọn"}],\n'
        '  "summary_text": "Đoạn thuyết minh ngắn gọn, chuẩn mực nghiệp vụ thẩm định EVN để lưu hồ sơ"\n'
        "}"
    )

    parsed, model_used, err = _call_coarena_json(system_prompt, user_prompt, model=model, timeout=45)
    if err or not parsed:
        return {"success": False, "message": err or "Không thể chạy AI đánh giá kết quả Mua Sắm Công"}

    rec_idx = parsed.get("recommended_index")
    if isinstance(rec_idx, str) and rec_idx.isdigit():
        rec_idx = int(rec_idx)
    if not isinstance(rec_idx, int) or rec_idx < 0 or rec_idx >= len(sliced):
        rec_idx = None

    rec_record = sliced[rec_idx] if rec_idx is not None else None
    rec_price = (
        float(rec_record.get("don_gia_truoc_thue") or rec_record.get("don_gia") or 0)
        if rec_record
        else 0.0
    )

    top_cands = []
    for tc in parsed.get("top_candidates") or []:
        if not isinstance(tc, dict):
            continue
        t_idx = tc.get("index")
        if isinstance(t_idx, int) and 0 <= t_idx < len(sliced):
            top_cands.append({
                "index": t_idx,
                "score": int(tc.get("score") or 0),
                "reason": str(tc.get("reason") or "").strip(),
            })

    return {
        "success": True,
        "model_used": model_used,
        "recommended_index": rec_idx,
        "recommended_record": rec_record,
        "recommended_price_pre_tax": rec_price,
        "confidence": str(parsed.get("confidence") or "LOW").upper(),
        "match_score": int(parsed.get("match_score") or 0),
        "unit_compatible": bool(parsed.get("unit_compatible", True)),
        "spec_comparison": str(parsed.get("spec_comparison") or "").strip(),
        "price_assessment": str(parsed.get("price_assessment") or "").strip(),
        "decision_recommendation": str(parsed.get("decision_recommendation") or "NEED_MANUAL_REVIEW").upper(),
        "top_candidates": top_cands[:3],
        "summary_text": str(parsed.get("summary_text") or "").strip(),
    }
