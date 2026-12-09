import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Search,
  Sparkles,
  Globe,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Bot,
  MinusCircle,
  Key,
  Calendar,
  Award,
  X,
  Check,
  ShieldAlert,
  Info,
} from "lucide-react";
import { useToast } from "../ui/Toast.jsx";
import { computeTimeDelta } from "../inspector/utils/keywordHelpers.js";

function fmt(val) {
  if (!val && val !== 0) return "—";
  return Math.round(Number(val)).toLocaleString("vi-VN");
}

function fmtVnd(val) {
  if (!val && val !== 0) return "—";
  return `${Math.round(Number(val)).toLocaleString("vi-VN")} ₫`;
}

const CONFIDENCE_STYLE = {
  HIGH: {
    label: "Tin cậy CAO",
    cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  MEDIUM: {
    label: "Tin cậy TRUNG BÌNH",
    cls: "bg-blue-50 text-blue-700 border-blue-200",
  },
  LOW: {
    label: "Tin cậy THẤP",
    cls: "bg-amber-50 text-amber-800 border-amber-200",
  },
  NONE: {
    label: "KHÔNG KHỚP QUY CÁCH",
    cls: "bg-rose-50 text-rose-700 border-rose-200",
  },
};

export default function MscControlledWorkspace({
  mscStatus,
  aiStatus,
  onOpenMscConfig,
  onDataChanged,
}) {
  const toast = useToast();

  // Danh sách vật tư từ hồ sơ
  const [items, setItems] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedIdx, setSelectedIdx] = useState(0);

  // Bộ lọc danh sách bên trái
  const [listSearch, setListSearch] = useState("");
  const [listFilter, setListFilter] = useState("all"); // 'all' | 'pending' | 'done' | 'savings'

  // Model CoArena đang chọn
  const [selectedModel, setSelectedModel] = useState("gemini-3-8-flash");

  // State cho 1 vật tư đang làm việc (Bước 1 -> Bước 2 -> Bước 3)
  const [keywordInput, setKeywordInput] = useState("");
  const [aiKeywordMeta, setAiKeywordMeta] = useState(null);
  const [extractingKw, setExtractingKw] = useState(false);

  const [searchingMsc, setSearchingMsc] = useState(false);
  const [mscResults, setMscResults] = useState([]);
  const [mscMeta, setMscMeta] = useState({
    keywordUsed: "",
    total: 0,
    pageNumber: 0,
    pageSize: 20,
    hasSearched: false,
  });
  const [resultQuickFilter, setResultQuickFilter] = useState("");

  const [selectedResultIdx, setSelectedResultIdx] = useState(null);
  const [selectingAi, setSelectingAi] = useState(false);
  const [aiSelection, setAiSelection] = useState(null);

  const [decisionNote, setDecisionNote] = useState("");
  const [savingDecision, setSavingDecision] = useState(false);

  useEffect(() => {
    if (aiStatus?.model) {
      setSelectedModel(aiStatus.model);
    }
  }, [aiStatus?.model]);

  // Nạp danh sách vật tư từ /api/dossier
  const fetchDossier = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetch("/api/dossier");
      const data = await res.json();
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (e) {
      console.error("Lỗi nạp dossier:", e);
      toast.error("Không thể tải danh sách vật tư từ máy chủ");
    } finally {
      setLoadingList(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchDossier();
  }, [fetchDossier]);

  const currentItem = items[selectedIdx] || null;
  const currentItemId = currentItem ? currentItem.id || selectedIdx + 1 : null;

  // Khi chuyển vật tư: nạp lại từ khóa + chứng cứ MSC đã lưu của vật tư đó (KHÔNG tự gọi API mạng!)
  useEffect(() => {
    if (!currentItem || !currentItemId) return;
    let cancelled = false;

    setKeywordInput(currentItem.search_keyword || "");
    setAiKeywordMeta(currentItem.ai_msc_keyword_meta || null);
    setResultQuickFilter("");
    setMscResults([]);
    setMscMeta({
      keywordUsed: currentItem.search_keyword || "",
      total: 0,
      pageNumber: 0,
      pageSize: 20,
      hasSearched: false,
    });
    setSelectedResultIdx(null);
    setAiSelection(null);
    setDecisionNote(currentItem.y_kien_tham_dinh || currentItem.danh_gia_ttd || "");

    fetch(`/api/evidence/get?item_id=${currentItemId}&step_type=muasamcong&_t=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (cancelled) return;
        const ev = res?.data;
        if (ev && typeof ev === "object") {
          const list = Array.isArray(ev.danh_sach_ket_qua) ? ev.danh_sach_ket_qua : [];
          if (ev.tu_khoa_tra_cuu && !currentItem.search_keyword) {
            setKeywordInput(ev.tu_khoa_tra_cuu);
          }
          if (list.length > 0) {
            setMscResults(list);
            setMscMeta({
              keywordUsed: ev.tu_khoa_tra_cuu || currentItem.search_keyword || "",
              total: ev.total_elements || list.length,
              pageNumber: ev.page_number || 0,
              pageSize: ev.page_size || 20,
              hasSearched: true,
            });
            if (typeof ev.selected_index === "number" && list[ev.selected_index]) {
              setSelectedResultIdx(ev.selected_index);
            }
          }
          if (ev.ai_selection) {
            setAiSelection(ev.ai_selection);
          }
          if (ev.summary_text && !currentItem.y_kien_tham_dinh) {
            setDecisionNote(ev.summary_text);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentItemId]);

  // Thống kê KPI trên cùng
  const kpi = useMemo(() => {
    let withKeyword = 0;
    let doneCount = 0;
    let savingsCount = 0;
    let totalTrinh = 0;
    let totalAfter = 0;
    let totalSavings = 0;

    items.forEach((it) => {
      const sl = parseFloat(it.so_luong) || 1;
      const dgT = parseFloat(it.don_gia_trinh) || 0;
      const dgTN = parseFloat(it.don_gia_thong_nhat) || 0;
      const ttT = parseFloat(it.thanh_tien_trinh) || sl * dgT;
      totalTrinh += ttT;

      if ((it.search_keyword || "").trim()) withKeyword++;

      const isDone = Boolean(
        dgTN > 0 ||
          it.msc_decision_mode ||
          (it.co_so_thong_nhat || "").toLowerCase().includes("mua sắm công"),
      );
      if (isDone) doneCount++;

      const ttAfter = dgTN > 0 ? parseFloat(it.thanh_tien_thong_nhat) || sl * dgTN : ttT;
      totalAfter += ttAfter;

      if (dgTN > 0 && dgT > dgTN) {
        savingsCount++;
        totalSavings += (dgT - dgTN) * sl;
      }
    });

    const pctDone = items.length > 0 ? (doneCount / items.length) * 100 : 0;
    const pctSavings = totalTrinh > 0 ? (totalSavings / totalTrinh) * 100 : 0;

    return {
      total: items.length,
      withKeyword,
      doneCount,
      pendingCount: items.length - doneCount,
      savingsCount,
      pctDone,
      totalTrinh,
      totalAfter,
      totalSavings,
      pctSavings,
    };
  }, [items]);

  // Danh sách bên trái sau lọc
  const filteredSidebarItems = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return items
      .map((it, origIdx) => {
        const dgT = parseFloat(it.don_gia_trinh) || 0;
        const dgTN = parseFloat(it.don_gia_thong_nhat) || 0;
        const isDone = Boolean(
          dgTN > 0 ||
            it.msc_decision_mode ||
            (it.co_so_thong_nhat || "").toLowerCase().includes("mua sắm công"),
        );
        const hasSavings = dgTN > 0 && dgT > dgTN;
        return { it, origIdx, isDone, hasSavings };
      })
      .filter(({ it, isDone, hasSavings }) => {
        if (listFilter === "pending" && isDone) return false;
        if (listFilter === "done" && !isDone) return false;
        if (listFilter === "savings" && !hasSavings) return false;
        if (q) {
          const hay = [it.stt, it.ma_vt, it.ten_vt, it.thong_so_kt, it.search_keyword]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [items, listSearch, listFilter]);

  // ── BƯỚC 1: AI COARENA TÁCH TỪ KHÓA ĐẶC THÙ CHO 1 VẬT TƯ ───────────────────
  const handleExtractKeywordAI = async () => {
    if (!currentItem || !currentItemId) return;
    setExtractingKw(true);
    try {
      const res = await fetch("/api/msc/ai-extract-keyword", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: currentItemId,
          item: currentItem,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.message || "Không thể tách từ khóa bằng AI CoArena");
        return;
      }

      setKeywordInput(data.primary_keyword || "");
      setAiKeywordMeta(data);
      setItems((prev) =>
        prev.map((it, idx) =>
          idx === selectedIdx
            ? { ...it, search_keyword: data.primary_keyword || "", ai_msc_keyword_meta: data }
            : it,
        ),
      );
      toast.success(`AI CoArena đã tách từ khóa: "${data.primary_keyword}"`);
    } catch (e) {
      toast.error("Lỗi kết nối tới dịch vụ AI CoArena");
    } finally {
      setExtractingKw(false);
    }
  };

  // ── BƯỚC 2: USER CHỦ ĐỘNG BẤM "TRA MSC" CHO 1 VẬT TƯ ──────────────────────
  const handleSearchMsc = async (pageNum = 0, pageSz = mscMeta.pageSize, overrideKw = null) => {
    if (!currentItem || !currentItemId) return;
    const kw = (overrideKw !== null ? overrideKw : keywordInput).trim();
    if (!kw) {
      toast.error("Vui lòng chạy 'Tách từ khóa AI' hoặc nhập từ khóa trước khi bấm Tra MSC");
      return;
    }

    setSearchingMsc(true);
    setAiSelection(null);
    setSelectedResultIdx(null);
    try {
      const res = await fetch("/api/msc/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keyword: kw,
          item: currentItem,
          page_number: pageNum,
          page_size: pageSz,
          save_evidence: false, // Chỉ lưu chính thức khi người dùng bấm Chốt & Lưu
        }),
      });
      const data = await res.json();

      if (res.status === 401 || data.need_login || data.auth_expired) {
        toast.error(
          data.message ||
            "Phiên Bearer Mua Sắm Công đã hết hạn. Vui lòng đăng nhập lại qua WebView (ID + Pass + OTP)!",
        );
        if (onOpenMscConfig) onOpenMscConfig();
        return;
      }

      if (!data.success) {
        toast.error(data.message || "Tra cứu Mua Sắm Công không thành công");
        return;
      }

      const an = data.analysis || {};
      const list = Array.isArray(an.danh_sach_ket_qua)
        ? an.danh_sach_ket_qua
        : Array.isArray(an.items)
          ? an.items
          : [];

      setMscResults(list);
      setMscMeta({
        keywordUsed: kw,
        total: an.total_elements ?? list.length,
        pageNumber: pageNum,
        pageSize: pageSz,
        hasSearched: true,
      });

      if (list.length === 0) {
        toast.info(`Từ khóa "${kw}" chưa có kết quả trên e-GP. Hãy thử từ khóa thay thế rộng hơn!`);
      } else {
        toast.success(`Tìm thấy ${an.total_elements ?? list.length} bản ghi trên Mua Sắm Công!`);
      }
    } catch (e) {
      toast.error("Lỗi kết nối khi tra cứu Mua Sắm Công");
    } finally {
      setSearchingMsc(false);
    }
  };

  // ── BƯỚC 3: AI COARENA LẦN 2 — CHỌN PHƯƠNG ÁN TỐI ƯU ──────────────────────
  const handleAiSelectBest = async () => {
    if (!currentItem || !currentItemId || mscResults.length === 0) return;
    setSelectingAi(true);
    try {
      const res = await fetch("/api/msc/ai-select-best", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: currentItemId,
          item: currentItem,
          candidates: mscResults,
          keyword: mscMeta.keywordUsed || keywordInput,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.message || "Không thể chạy AI đánh giá danh sách kết quả");
        return;
      }

      setAiSelection(data);
      if (typeof data.recommended_index === "number" && mscResults[data.recommended_index]) {
        setSelectedResultIdx(data.recommended_index);
      }
      if (data.summary_text) {
        setDecisionNote(data.summary_text);
      }
      toast.success("AI CoArena đã hoàn tất phân tích & đề xuất phương án tối ưu!");
    } catch (e) {
      toast.error("Lỗi khi gọi AI CoArena phân tích kết quả");
    } finally {
      setSelectingAi(false);
    }
  };

  // ── CHỐT & LƯU QUYẾT ĐỊNH CỦA NGƯỜI DÙNG ───────────────────────────────────
  const handleApplyDecision = async (mode) => {
    if (!currentItem || !currentItemId) return;
    const chosenRec =
      mode === "APPLY_MSC" && selectedResultIdx !== null ? mscResults[selectedResultIdx] : null;

    if (mode === "APPLY_MSC" && !chosenRec) {
      toast.error("Hãy chọn 1 dòng kết quả trong bảng Mua Sắm Công để áp dụng");
      return;
    }

    setSavingDecision(true);
    try {
      const res = await fetch("/api/msc/apply-decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_id: currentItemId,
          mode,
          keyword: mscMeta.keywordUsed || keywordInput,
          selected_index: mode === "APPLY_MSC" ? selectedResultIdx : null,
          selected_record: chosenRec,
          candidates: mscResults,
          summary_text: decisionNote,
          ai_selection: aiSelection,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.message || "Lưu quyết định thất bại");
        return;
      }

      setItems((prev) =>
        prev.map((it, idx) => (idx === selectedIdx ? { ...it, ...data.item } : it)),
      );
      if (onDataChanged) onDataChanged();
      toast.success(
        mode === "APPLY_MSC"
          ? `Đã chốt giá Mua Sắm Công ${fmtVnd(data.item?.don_gia_thong_nhat)} cho mục #${currentItem.stt || selectedIdx + 1}`
          : `Đã xác nhận giữ nguyên đơn giá trình cho mục #${currentItem.stt || selectedIdx + 1}`,
      );
    } catch (e) {
      toast.error("Lỗi khi lưu kết quả thẩm định");
    } finally {
      setSavingDecision(false);
    }
  };

  // Lọc nhanh ngay trong bảng kết quả MSC đã tải
  const displayedMscResults = useMemo(() => {
    const q = resultQuickFilter.trim().toLowerCase();
    return mscResults
      .map((rec, idx) => ({ rec, idx }))
      .filter(({ rec }) => {
        if (!q) return true;
        const hay = [
          rec.danh_muc,
          rec.thong_so_kt,
          rec.hang_sx,
          rec.xuat_xu,
          rec.ma_tbmt,
          rec.ben_moi_thau,
          rec.dvt,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
  }, [mscResults, resultQuickFilter]);

  const dgTrinhCur = parseFloat(currentItem?.don_gia_trinh) || 0;
  const slCur = parseFloat(currentItem?.so_luong) || 1;
  const ttTrinhCur = parseFloat(currentItem?.thanh_tien_trinh) || slCur * dgTrinhCur;
  const selectedRecord = selectedResultIdx !== null ? mscResults[selectedResultIdx] : null;
  const confStyle =
    CONFIDENCE_STYLE[aiSelection?.confidence] || CONFIDENCE_STYLE.MEDIUM;

  const totalPages = Math.max(1, Math.ceil((mscMeta.total || 0) / (mscMeta.pageSize || 20)));

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-50 h-full">
      {/* 1. COMPACT HORIZONTAL KPI SUMMARY BAR (~52px) */}
      <section className="bg-white border-b border-slate-200 px-4 py-2 shrink-0 select-none">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-y-2 divide-x-0 lg:divide-x divide-slate-200 items-center">
          <div className="lg:pr-4">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Danh mục hồ sơ
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-base font-bold text-slate-900 tabular-nums">
                {kpi.total} mục
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                ({kpi.withKeyword} có từ khóa AI)
              </span>
            </div>
          </div>

          <div className="lg:px-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                Tiến độ tra cứu MSC
              </span>
              <span className="text-[11px] font-semibold text-[#0F6CBD] tabular-nums">
                {kpi.pctDone.toFixed(0)}%
              </span>
            </div>
            <div className="flex items-center gap-2.5 mt-1">
              <span className="text-sm font-bold text-slate-900 tabular-nums shrink-0">
                {kpi.doneCount} / {kpi.total} mục
              </span>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F6CBD] rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, kpi.pctDone)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="lg:px-4">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Tổng giá trình duyệt
            </span>
            <div className="text-base font-bold text-slate-800 tabular-nums mt-0.5">
              {fmtVnd(kpi.totalTrinh)}
            </div>
          </div>

          <div className="lg:px-4">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Tổng sau đối chiếu MSC
            </span>
            <div className="text-base font-bold text-[#0F6CBD] tabular-nums mt-0.5">
              {fmtVnd(kpi.totalAfter)}
            </div>
          </div>

          <div className="col-span-2 sm:col-span-1 lg:pl-4">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Tiết kiệm qua MSC
            </span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-base font-bold text-emerald-600 tabular-nums">
                {kpi.totalSavings > 0 ? `-${fmtVnd(kpi.totalSavings)}` : "0 ₫"}
              </span>
              {kpi.totalSavings > 0 && (
                <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 tabular-nums">
                  -{kpi.pctSavings.toFixed(2)}%
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. SPLIT WORKSPACE: DANH SÁCH VẬT TƯ (TRÁI) + QUY TRÌNH TRA MSC 3 BƯỚC (PHẢI) */}
      <div className="flex-1 flex overflow-hidden min-h-0">
        {/* CỘT TRÁI: DANH SÁCH VẬT TƯ */}
        <aside className="w-[340px] lg:w-[370px] bg-white border-r border-slate-200 flex flex-col shrink-0">
          <div className="p-2.5 border-b border-slate-200 bg-slate-50/70 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Lọc nhanh vật tư theo STT, tên, mã..."
                className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F6CBD]"
              />
              {listSearch && (
                <button
                  type="button"
                  onClick={() => setListSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-0.5 bg-slate-200/70 p-0.5 rounded-md text-[11px] font-medium">
              {[
                { id: "all", label: `Tất cả (${kpi.total})` },
                { id: "pending", label: `Chưa (${kpi.pendingCount})` },
                { id: "done", label: `Xong (${kpi.doneCount})` },
                { id: "savings", label: `Giảm (${kpi.savingsCount})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setListFilter(t.id)}
                  className={`h-6 rounded transition cursor-pointer tabular-nums ${
                    listFilter === t.id
                      ? "bg-white text-slate-900 shadow-2xs font-semibold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loadingList ? (
              <div className="p-8 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-[#0F6CBD]" />
                <span>Đang tải danh sách vật tư...</span>
              </div>
            ) : filteredSidebarItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Không có vật tư phù hợp bộ lọc.
              </div>
            ) : (
              filteredSidebarItems.map(({ it, origIdx, isDone, hasSavings }) => {
                const isSelected = origIdx === selectedIdx;
                const dgT = parseFloat(it.don_gia_trinh) || 0;
                const dgTN = parseFloat(it.don_gia_thong_nhat) || 0;
                const pct = hasSavings && dgT > 0 ? (((dgT - dgTN) / dgT) * 100).toFixed(1) : null;

                return (
                  <button
                    key={it.id || origIdx}
                    type="button"
                    onClick={() => setSelectedIdx(origIdx)}
                    className={`w-full text-left px-3 py-2.5 transition cursor-pointer border-l-2 ${
                      isSelected
                        ? "bg-[#EFF6FC]/80 border-l-[#0F6CBD]"
                        : "bg-white hover:bg-slate-50 border-l-transparent"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-mono font-semibold text-slate-500 tabular-nums shrink-0">
                            #{it.stt || origIdx + 1}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {it.ten_vt || "Chưa có tên"}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {it.thong_so_kt || it.ma_vt || "Chưa có quy cách"}
                        </div>
                      </div>
                      <span
                        className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                          hasSavings
                            ? "bg-emerald-500"
                            : isDone
                              ? "bg-[#0F6CBD]"
                              : it.search_keyword
                                ? "bg-amber-400"
                                : "bg-slate-300"
                        }`}
                        title={
                          hasSavings
                            ? "Đã chốt giảm giá MSC"
                            : isDone
                              ? "Đã chốt giá"
                              : it.search_keyword
                                ? "Đã có từ khóa"
                                : "Chưa tra cứu"
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between mt-1.5 text-[11px] tabular-nums">
                      <span className="text-slate-500">
                        {it.so_luong || 1} {it.dvt || ""} · ĐG: <strong className="text-slate-700">{fmt(dgT)}</strong>
                      </span>
                      <div className="flex items-center gap-1">
                        {pct && (
                          <span className="px-1.5 py-0 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                            -{pct}%
                          </span>
                        )}
                        {!pct && isDone && (
                          <span className="px-1.5 py-0 rounded bg-blue-50 text-[#0F548C] border border-blue-200 text-[10px] font-medium">
                            Đã chốt
                          </span>
                        )}
                        {!isDone && it.search_keyword && (
                          <span className="px-1.5 py-0 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-medium">
                            Có từ khóa
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* CỘT PHẢI: BÀN LÀM VIỆC TRA MSC TRỰC QUAN 3 BƯỚC CÓ KIỂM SOÁT */}
        <section className="flex-1 flex flex-col overflow-hidden bg-slate-50/60 min-w-0">
          {!currentItem ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
              Chọn 1 vật tư bên trái (hoặc nạp file Excel dự toán) để bắt đầu tra cứu Mua Sắm Công.
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {/* THẺ THÔNG TIN VẬT TƯ ĐANG TRA */}
              <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-mono font-bold text-slate-700 tabular-nums">
                        Mục #{currentItem.stt || selectedIdx + 1}
                      </span>
                      {currentItem.ma_vt && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-mono text-slate-600">
                          Mã ERP: {currentItem.ma_vt}
                        </span>
                      )}
                      {currentItem.hang_sx && (
                        <span className="text-[11px] text-slate-500">
                          Hãng/XX: <strong className="text-slate-700">{currentItem.hang_sx}</strong>
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 mt-1.5 leading-snug">
                      {currentItem.ten_vt}
                    </h2>
                    {currentItem.thong_so_kt && (
                      <p className="text-xs text-slate-600 mt-1 bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200/70 leading-relaxed">
                        <strong className="text-slate-700">Quy cách KT:</strong> {currentItem.thong_so_kt}
                      </p>
                    )}
                  </div>

                  {/* Điều hướng từng mục + Chọn Model CoArena */}
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedIdx((i) => Math.max(0, i - 1))}
                        disabled={selectedIdx <= 0}
                        className="h-7 px-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Trước
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIdx((i) => Math.min(items.length - 1, i + 1))}
                        disabled={selectedIdx >= items.length - 1}
                        className="h-7 px-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                      >
                        Tiếp <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <select
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                      title="Chọn model AI CoArena"
                      className="h-7 px-2 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 focus:outline-none focus:border-[#0F6CBD]"
                    >
                      {(aiStatus?.available_models || [
                        "gemini-3-8-flash",
                        "deepseek-v4-1-flash-1017",
                        "ministral-3-14b",
                      ]).map((m) => (
                        <option key={m} value={m}>
                          CoArena: {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 pt-2.5 border-t border-slate-100 text-xs tabular-nums">
                  <div>
                    <span className="text-[11px] text-slate-400 block">Đơn vị tính / SL</span>
                    <strong className="text-slate-800">
                      {slCur} {currentItem.dvt || "—"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-400 block">Đơn giá trình</span>
                    <strong className="text-slate-900">{fmtVnd(dgTrinhCur)}</strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-400 block">Thành tiền trình</span>
                    <strong className="text-slate-800">{fmtVnd(ttTrinhCur)}</strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-400 block">Đơn giá đã chốt</span>
                    <strong className="text-[#0F6CBD]">
                      {parseFloat(currentItem.don_gia_thong_nhat) > 0
                        ? fmtVnd(currentItem.don_gia_thong_nhat)
                        : "Chưa chốt"}
                    </strong>
                  </div>
                </div>
              </div>

              {/* ═══════════════════════════════════════════════════════════════ */}
              {/* BƯỚC 1: AI COARENA TÁCH TỪ KHÓA ĐẶC THÙ + BƯỚC 2: BẤM TRA MSC  */}
              {/* ═══════════════════════════════════════════════════════════════ */}
              <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-[#EFF6FC] text-[#0F6CBD] border border-[#0F6CBD]/30 text-[11px] font-bold flex items-center justify-center">
                      1
                    </span>
                    <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                      Tách từ khóa đặc thù (AI CoArena) &amp; Tra cứu Mua Sắm Công
                    </h3>
                  </div>
                  {!mscStatus?.active && (
                    <button
                      type="button"
                      onClick={onOpenMscConfig}
                      className="h-6 px-2.5 rounded text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 flex items-center gap-1 cursor-pointer"
                    >
                      <ShieldAlert className="w-3 h-3" /> Bearer MSC chưa kích hoạt — Đăng nhập WebView
                    </button>
                  )}
                </div>

                {/* Hàng điều khiển chính: Tách từ khóa AI -> Ô từ khóa -> Nút Tra MSC */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExtractKeywordAI}
                    disabled={extractingKw}
                    className="h-9 px-3.5 rounded-md text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white flex items-center justify-center gap-1.5 transition shrink-0 cursor-pointer"
                  >
                    {extractingKw ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Đang tách từ khóa...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                        <span>1. Tách từ khóa AI</span>
                      </>
                    )}
                  </button>

                  <div className="relative flex-1">
                    <Key className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={keywordInput}
                      onChange={(e) => setKeywordInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSearchMsc(0);
                      }}
                      placeholder="Từ khóa đặc thù để tra Mua Sắm Công (có thể sửa tay)..."
                      className="w-full h-9 pl-9 pr-3 text-xs font-semibold bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-[#0F6CBD] focus:ring-2 focus:ring-[#0F6CBD]/20"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSearchMsc(0)}
                    disabled={searchingMsc || !keywordInput.trim()}
                    className="h-9 px-4 rounded-md text-xs font-semibold bg-[#0F6CBD] hover:bg-[#115EA3] disabled:opacity-50 text-white shadow-xs flex items-center justify-center gap-1.5 transition shrink-0 cursor-pointer"
                  >
                    {searchingMsc ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Đang tra MSC...</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-3.5 h-3.5" />
                        <span>2. Tra MSC</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Gợi ý từ khóa phụ & phân tích từ AI CoArena Lần 1 */}
                {aiKeywordMeta && (
                  <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 space-y-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Từ khóa thay thế (bấm để chọn):
                      </span>
                      {aiKeywordMeta.primary_keyword && (
                        <button
                          type="button"
                          onClick={() => setKeywordInput(aiKeywordMeta.primary_keyword)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                            keywordInput === aiKeywordMeta.primary_keyword
                              ? "bg-[#EFF6FC] border-[#0F6CBD] text-[#0F548C]"
                              : "bg-white border-slate-200 text-slate-700 hover:border-[#0F6CBD]"
                          }`}
                        >
                          ★ {aiKeywordMeta.primary_keyword}
                        </button>
                      )}
                      {(aiKeywordMeta.alternative_keywords || []).map((alt, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setKeywordInput(alt)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                            keywordInput === alt
                              ? "bg-[#EFF6FC] border-[#0F6CBD] text-[#0F548C]"
                              : "bg-white border-slate-200 text-slate-600 hover:border-[#0F6CBD]"
                          }`}
                        >
                          {alt}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                      {aiKeywordMeta.detected_brand && (
                        <span>
                          Hãng: <strong className="text-slate-800">{aiKeywordMeta.detected_brand}</strong>
                        </span>
                      )}
                      {aiKeywordMeta.detected_model && (
                        <span>
                          Model/Quy cách lõi:{" "}
                          <strong className="font-mono text-slate-800">{aiKeywordMeta.detected_model}</strong>
                        </span>
                      )}
                      {aiKeywordMeta.unit_note && (
                        <span className="text-amber-700">
                          ĐVT: <strong>{aiKeywordMeta.unit_note}</strong>
                        </span>
                      )}
                    </div>

                    {aiKeywordMeta.reasoning && (
                      <div className="text-[11px] text-slate-500 flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{aiKeywordMeta.reasoning}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ═══════════════════════════════════════════════════════════════ */}
              {/* BƯỚC 2B + BƯỚC 3: KẾT QUẢ MSC & AI COARENA CHỌN TỐI ƯU         */}
              {/* ═══════════════════════════════════════════════════════════════ */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
                {/* Toolbar của bảng kết quả MSC */}
                <div className="px-3.5 py-2.5 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-[#EFF6FC] text-[#0F6CBD] border border-[#0F6CBD]/30 text-[11px] font-bold flex items-center justify-center">
                      2
                    </span>
                    <span className="text-xs font-bold text-slate-800">
                      Kết quả từ Cổng Mua Sắm Công
                    </span>
                    {mscMeta.hasSearched && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200/80 text-slate-700 tabular-nums">
                        {mscMeta.total.toLocaleString("vi-VN")} bản ghi (từ khóa: "{mscMeta.keywordUsed}")
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {mscResults.length > 0 && (
                      <>
                        <input
                          type="text"
                          value={resultQuickFilter}
                          onChange={(e) => setResultQuickFilter(e.target.value)}
                          placeholder="Lọc trong bảng kết quả..."
                          className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md w-44 focus:outline-none focus:border-[#0F6CBD]"
                        />

                        <button
                          type="button"
                          onClick={handleAiSelectBest}
                          disabled={selectingAi}
                          className="h-8 px-3 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                        >
                          {selectingAi ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>AI đang chọn...</span>
                            </>
                          ) : (
                            <>
                              <Bot className="w-3.5 h-3.5" />
                              <span>3. AI CoArena Chọn Tối Ưu</span>
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* THẺ ĐỀ XUẤT CỦA AI COARENA LẦN 2 (hiện sau khi bấm Bước 3) */}
                {aiSelection && (
                  <div className="m-3 p-3.5 rounded-xl border border-[#0F6CBD]/30 bg-[#EFF6FC]/50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <Award className="w-4 h-4 text-[#0F6CBD]" />
                        <span className="text-xs font-bold text-slate-900">
                          Đề xuất tối ưu từ AI CoArena ({aiSelection.model_used})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${confStyle.cls}`}
                        >
                          {confStyle.label} · {aiSelection.match_score}/100
                        </span>
                        {!aiSelection.unit_compatible && (
                          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" /> Cảnh báo lệch ĐVT
                          </span>
                        )}
                      </div>

                      {aiSelection.recommended_index !== null && (
                        <span className="text-xs font-bold text-[#0F548C] tabular-nums">
                          Đề xuất dòng #{aiSelection.recommended_index + 1}:{" "}
                          {fmtVnd(aiSelection.recommended_price_pre_tax)} (trước thuế)
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                      <div className="bg-white/90 p-2.5 rounded-lg border border-slate-200/80">
                        <span className="text-[10.5px] font-semibold text-slate-500 uppercase block mb-0.5">
                          So sánh quy cách kỹ thuật
                        </span>
                        <p className="text-slate-700 leading-relaxed">
                          {aiSelection.spec_comparison || "—"}
                        </p>
                      </div>
                      <div className="bg-white/90 p-2.5 rounded-lg border border-slate-200/80">
                        <span className="text-[10.5px] font-semibold text-slate-500 uppercase block mb-0.5">
                          Đánh giá đơn giá
                        </span>
                        <p className="text-slate-700 leading-relaxed">
                          {aiSelection.price_assessment || "—"}
                        </p>
                      </div>
                    </div>

                    {Array.isArray(aiSelection.top_candidates) && aiSelection.top_candidates.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                        <span className="text-slate-500 font-semibold">Ứng viên AI xếp hạng:</span>
                        {aiSelection.top_candidates.map((tc, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setSelectedResultIdx(tc.index)}
                            className={`px-2 py-0.5 rounded-md border transition cursor-pointer ${
                              selectedResultIdx === tc.index
                                ? "bg-[#0F6CBD] text-white border-[#0F6CBD]"
                                : "bg-white text-slate-700 border-slate-200 hover:border-[#0F6CBD]"
                            }`}
                            title={tc.reason}
                          >
                            Dòng #{tc.index + 1} ({tc.score}đ) — {tc.reason.slice(0, 48)}
                            {tc.reason.length > 48 ? "..." : ""}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* BẢNG DANH SÁCH KẾT QUẢ MUA SẮM CÔNG */}
                {mscResults.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    {mscMeta.hasSearched
                      ? `Không tìm thấy bản ghi trúng thầu nào cho từ khóa "${mscMeta.keywordUsed}". Hãy thử chọn từ khóa thay thế hoặc rút gọn từ khóa rồi bấm "2. Tra MSC".`
                      : 'Bấm "1. Tách từ khóa AI" rồi bấm "2. Tra MSC" để xem danh sách đơn giá trúng thầu.'}
                  </div>
                ) : (
                  <>
                    <div className="max-h-[340px] overflow-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 font-semibold border-b border-slate-200">
                          <tr className="h-8">
                            <th className="w-9 px-2 text-center">Chọn</th>
                            <th className="w-10 px-2 text-center">#</th>
                            <th className="min-w-[260px] px-2.5">Tên hàng hóa &amp; Thông số KT (e-GP)</th>
                            <th className="w-16 px-2 text-center">ĐVT</th>
                            <th className="w-28 px-2">Hãng / XX</th>
                            <th className="w-24 px-2 text-center">Ngày trúng</th>
                            <th className="w-28 px-2 text-right">Giá gốc e-GP</th>
                            <th className="w-32 px-2.5 text-right bg-[#EFF6FC]/60 text-[#0F548C]">
                              Giá trước thuế
                            </th>
                            <th className="w-20 px-2 text-right">So ĐG trình</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {displayedMscResults.map(({ rec, idx }) => {
                            const isPicked = selectedResultIdx === idx;
                            const isAiPick = aiSelection?.recommended_index === idx;
                            const preTax = Number(rec.don_gia_truoc_thue || rec.don_gia || 0);
                            const rawEgp = Number(rec.don_gia_goc_egp || 0);
                            const diffPct =
                              dgTrinhCur > 0 && preTax > 0
                                ? (((preTax - dgTrinhCur) / dgTrinhCur) * 100).toFixed(1)
                                : null;
                            const td = computeTimeDelta(rec.ngay_trung || "");

                            return (
                              <tr
                                key={rec.id || idx}
                                onClick={() => setSelectedResultIdx(idx)}
                                className={`cursor-pointer transition-colors ${
                                  isPicked
                                    ? "bg-[#EFF6FC]/85"
                                    : isAiPick
                                      ? "bg-emerald-50/40 hover:bg-emerald-50/70"
                                      : "bg-white hover:bg-slate-50"
                                }`}
                              >
                                <td className="px-2 py-2 text-center">
                                  <span
                                    className={`w-4 h-4 rounded-full inline-flex items-center justify-center border ${
                                      isPicked
                                        ? "bg-[#0F6CBD] border-[#0F6CBD] text-white"
                                        : "border-slate-300 bg-white"
                                    }`}
                                  >
                                    {isPicked && <Check className="w-2.5 h-2.5" />}
                                  </span>
                                </td>
                                <td className="px-2 py-2 text-center font-mono text-slate-400 tabular-nums">
                                  {idx + 1}
                                </td>
                                <td className="px-2.5 py-2 max-w-[340px]">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-slate-900 leading-snug">
                                      {rec.danh_muc || "—"}
                                    </span>
                                    {isAiPick && (
                                      <span className="px-1.5 py-0 rounded bg-[#0F6CBD] text-white text-[9.5px] font-bold">
                                        ✨ AI Đề xuất
                                      </span>
                                    )}
                                  </div>
                                  {rec.thong_so_kt && (
                                    <div
                                      className="text-[11px] text-slate-500 line-clamp-2 mt-0.5"
                                      title={rec.thong_so_kt}
                                    >
                                      {rec.thong_so_kt}
                                    </div>
                                  )}
                                  <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                                    TBMT: <span className="font-mono text-slate-600">{rec.ma_tbmt || "—"}</span>
                                    {rec.ben_moi_thau ? ` · ${rec.ben_moi_thau}` : ""}
                                  </div>
                                </td>
                                <td className="px-2 py-2 text-center text-slate-700 font-medium">
                                  {rec.dvt || "—"}
                                </td>
                                <td className="px-2 py-2 text-[11px] text-slate-600">
                                  <div className="truncate max-w-[110px]" title={[rec.hang_sx, rec.xuat_xu].filter(Boolean).join(" / ")}>
                                    {[rec.hang_sx, rec.xuat_xu].filter(Boolean).join(" / ") || "—"}
                                  </div>
                                </td>
                                <td className="px-2 py-2 text-center tabular-nums">
                                  <div className="text-[11px] text-slate-700">{rec.ngay_trung || "—"}</div>
                                  {td?.isOver12Months && (
                                    <span className="inline-flex items-center gap-0.5 px-1 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9.5px] font-semibold">
                                      <Calendar className="w-2.5 h-2.5" /> &gt;12T
                                    </span>
                                  )}
                                </td>
                                <td className="px-2 py-2 text-right text-slate-500 tabular-nums">
                                  {fmt(rawEgp)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-bold text-[#0F548C] bg-[#EFF6FC]/30 tabular-nums">
                                  {fmt(preTax)}
                                </td>
                                <td className="px-2 py-2 text-right tabular-nums">
                                  {diffPct === null ? (
                                    "—"
                                  ) : Number(diffPct) < 0 ? (
                                    <span className="font-semibold text-emerald-600">{diffPct}%</span>
                                  ) : Number(diffPct) > 0 ? (
                                    <span className="font-semibold text-rose-600">+{diffPct}%</span>
                                  ) : (
                                    <span className="text-slate-400">0.0%</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Phân trang kết quả MSC */}
                    {totalPages > 1 && (
                      <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                        <span className="tabular-nums">
                          Trang <strong>{mscMeta.pageNumber + 1}</strong> / {totalPages}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={mscMeta.pageNumber <= 0 || searchingMsc}
                            onClick={() => handleSearchMsc(mscMeta.pageNumber - 1)}
                            className="h-7 px-2.5 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                          >
                            Trang trước
                          </button>
                          <button
                            type="button"
                            disabled={mscMeta.pageNumber + 1 >= totalPages || searchingMsc}
                            onClick={() => handleSearchMsc(mscMeta.pageNumber + 1)}
                            className="h-7 px-2.5 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                          >
                            Trang sau
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* THANH CHỐT QUYẾT ĐỊNH CỦA NGƯỜI DÙNG */}
                <div className="p-3.5 bg-slate-50/90 border-t border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between text-xs flex-wrap gap-2">
                    <span className="font-semibold text-slate-700">
                      Thuyết minh lưu hồ sơ thẩm định (Cơ sở Mua Sắm Công):
                    </span>
                    {selectedRecord && (
                      <span className="text-[#0F548C] font-semibold tabular-nums">
                        Đang chọn dòng #{selectedResultIdx + 1}:{" "}
                        {fmtVnd(selectedRecord.don_gia_truoc_thue || selectedRecord.don_gia)} (TBMT:{" "}
                        {selectedRecord.ma_tbmt || "—"})
                      </span>
                    )}
                  </div>

                  <textarea
                    rows={2}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Nội dung thuyết minh cơ sở giá Mua Sắm Công (tự điền khi chạy AI CoArena Lần 2 hoặc nhập tay)..."
                    className="w-full p-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-[#0F6CBD]"
                  />

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleApplyDecision("KEEP_PROPOSED")}
                      disabled={savingDecision}
                      className="h-8 px-3 rounded-md text-xs font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <MinusCircle className="w-3.5 h-3.5 text-slate-500" />
                      <span>Không tương đồng — Giữ đơn giá trình ({fmtVnd(dgTrinhCur)})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleApplyDecision("APPLY_MSC")}
                      disabled={savingDecision || !selectedRecord}
                      className="h-8 px-4 rounded-md text-xs font-semibold bg-[#0F6CBD] hover:bg-[#115EA3] disabled:opacity-40 text-white shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {savingDecision ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {selectedRecord
                          ? `Áp dụng dòng #${selectedResultIdx + 1} (${fmtVnd(selectedRecord.don_gia_truoc_thue || selectedRecord.don_gia)}) & Lưu`
                          : "Chọn 1 dòng MSC để áp dụng & Lưu"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
