import React, { useState, useEffect } from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Zap,
  CheckCircle2,
  FileText,
  FileDown,
  ExternalLink,
  RotateCcw,
  MinusCircle,
  Loader2,
  Key,
  Save,
} from "lucide-react";
import { buildCompletedAuditSteps } from "../../utils/evidenceAdapter.js";

function fmtNum(val) {
  if (val === null || val === undefined || isNaN(val)) return "";
  return Math.round(Number(val)).toLocaleString("vi-VN");
}

function fmtVnd(val) {
  if (!val && val !== 0) return "—";
  return `${Math.round(Number(val)).toLocaleString("vi-VN")} ₫`;
}

function parseNum(str) {
  const cleaned = String(str || "").replace(/[^\d]/g, "");
  return cleaned ? parseInt(cleaned, 10) : 0;
}

export default function ItemDetailDrawer({
  item,
  origIdx,
  isSaved,
  keyword,
  isRunning,
  onClose,
  onNavigate,
  onKeywordChange,
  onApplyPrice,
  onKeepTrinhPrice,
  onRun5Pillars,
  onOpenAuditModal,
  onOpenInspector,
  onExportPdf,
}) {
  const [priceInput, setPriceInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [kwInput, setKwInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [pillarSteps, setPillarSteps] = useState([]);

  const itemId = item ? item.id || origIdx + 1 : null;
  const dgTrinh = parseFloat(item?.don_gia_trinh) || 0;
  const sl = parseFloat(item?.so_luong) || 1;
  const ttTrinh = parseFloat(item?.thanh_tien_trinh) || sl * dgTrinh;

  // Đồng bộ form khi đổi item
  useEffect(() => {
    if (!item) return;
    const curPrice = parseFloat(item.don_gia_thong_nhat) || dgTrinh;
    setPriceInput(fmtNum(curPrice));
    setNoteInput(item.y_kien_tham_dinh || item.danh_gia_ttd || "");
    setKwInput(keyword || "");
  }, [item?.id, item?.don_gia_thong_nhat, item?.y_kien_tham_dinh, item?.danh_gia_ttd, keyword]);

  // Nạp 5 trụ cột đối chiếu thật từ /api/evidence/get
  useEffect(() => {
    if (!item || !itemId) return;
    let cancelled = false;
    setLoadingEvidence(true);

    fetch(`/api/evidence/get?item_id=${itemId}&_t=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data.evidence) {
          setPillarSteps(buildCompletedAuditSteps(data.evidence, item));
        } else {
          setPillarSteps([]);
        }
      })
      .catch(() => {
        if (!cancelled) setPillarSteps([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingEvidence(false);
      });

    return () => {
      cancelled = true;
    };
  }, [itemId, item?.don_gia_thong_nhat, isRunning]);

  // Phím tắt Esc đóng drawer, Alt+←/→ chuyển mục
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        onNavigate(-1);
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        onNavigate(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose, onNavigate]);

  if (!item) return null;

  const numericPrice = parseNum(priceInput);
  const diffUnit = numericPrice - dgTrinh;
  const diffPct = dgTrinh > 0 ? ((diffUnit / dgTrinh) * 100).toFixed(2) : "0.00";
  const hasTN = parseFloat(item.don_gia_thong_nhat) > 0;

  // Tìm gợi ý thấp nhất từ 5 trụ cột có giá > 0
  const validPillarPrices = pillarSteps
    .map((s) => ({ name: s.name, price: Number(s.price || 0) }))
    .filter((s) => s.price > 0);
  const lowestPillar =
    validPillarPrices.length > 0
      ? validPillarPrices.reduce((min, cur) => (cur.price < min.price ? cur : min))
      : null;

  const handleSaveManual = async () => {
    setSaving(true);
    try {
      await onApplyPrice(item, origIdx, {
        don_gia_thong_nhat: numericPrice,
        co_so_thong_nhat: item.co_so_thong_nhat || "Thẩm định viên điều chỉnh trực tiếp",
        y_kien_tham_dinh: noteInput,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClickPillar = async (step) => {
    const p = Number(step.price || 0);
    if (p <= 0) return;
    setPriceInput(fmtNum(p));
    const autoNote = `Thẩm định theo nguồn ${step.name}: ${fmtVnd(p)}${step.detail ? ` — ${step.detail}` : ""}`;
    setNoteInput(autoNote);
    await onApplyPrice(item, origIdx, {
      don_gia_thong_nhat: p,
      co_so_thong_nhat: step.name,
      y_kien_tham_dinh: autoNote,
    });
  };

  return (
    <aside className="w-full sm:w-[460px] bg-white border-l border-slate-200 shadow-2xl flex flex-col shrink-0 z-30 fixed sm:static inset-y-0 right-0">
      {/* Header Drawer */}
      <div className="h-12 px-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-slate-200/80 text-slate-800 shrink-0 tabular-nums">
            #{item.stt || origIdx + 1} · {item.ma_vt || "Chưa có mã ERP"}
          </span>
          {isSaved ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Đã lưu CSDL
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/80 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              Chưa lưu
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate(-1)}
            title="Mục trước (Alt+←)"
            className="w-7 h-7 rounded hover:bg-slate-200/70 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(1)}
            title="Mục tiếp theo (Alt+→)"
            className="w-7 h-7 rounded hover:bg-slate-200/70 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <div className="w-px h-4 bg-slate-200 mx-1" />
          <button
            type="button"
            onClick={onClose}
            title="Đóng ngăn chi tiết (Esc)"
            className="w-7 h-7 rounded hover:bg-slate-200/70 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body Drawer */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 select-text">
        {/* Section A: Thông tin vật tư & Quy cách */}
        <div>
          <h3 className="text-sm font-semibold text-slate-900 leading-snug">
            {item.ten_vt || "Vật tư chưa có tên"}
          </h3>

          {(item.thong_so_kt || item.part_no || item.hang_sx || item.pycvt) && (
            <div className="text-xs text-slate-600 mt-1.5 bg-slate-50 p-2.5 rounded-md border border-slate-200/80 leading-relaxed space-y-1">
              {item.thong_so_kt && <p>{item.thong_so_kt}</p>}
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                {item.pycvt && (
                  <span>
                    PYCVT: <strong className="font-mono text-slate-700">{item.pycvt}</strong>
                  </span>
                )}
                {(item.hang_sx || item.xuat_xu) && (
                  <span>
                    HSX/XX: <strong className="text-slate-700">{[item.hang_sx, item.xuat_xu].filter(Boolean).join(" / ")}</strong>
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 mt-2.5 text-xs">
            <div className="bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200/70">
              <span className="text-[11px] text-slate-400 block">SL / ĐVT</span>
              <span className="font-semibold text-slate-800 tabular-nums">
                {sl} {item.dvt || ""}
              </span>
            </div>
            <div className="bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200/70">
              <span className="text-[11px] text-slate-400 block">Đơn giá trình</span>
              <span className="font-semibold text-slate-800 tabular-nums">
                {fmtVnd(dgTrinh)}
              </span>
            </div>
            <div className="bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200/70">
              <span className="text-[11px] text-slate-400 block">Thành tiền trình</span>
              <span className="font-semibold text-slate-800 tabular-nums">
                {fmtVnd(ttTrinh)}
              </span>
            </div>
          </div>

          {/* Từ khóa tra cứu dùng chung 5 cơ sở (đưa gọn vào Drawer thay vì chiếm 1 cột 200px trong bảng) */}
          <div className="mt-2.5 flex items-center gap-1.5">
            <div className="relative flex-1">
              <Key className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={kwInput}
                onChange={(e) => {
                  setKwInput(e.target.value);
                  onKeywordChange(itemId, e.target.value);
                }}
                placeholder="Từ khóa tra cứu 5 cơ sở..."
                className="w-full h-8 pl-8 pr-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-[#0F6CBD] focus:ring-1 focus:ring-[#0F6CBD]/30"
              />
            </div>
            <button
              type="button"
              onClick={() => onRun5Pillars(itemId, true, true)}
              disabled={isRunning}
              title="Quét lại 5 cơ sở theo từ khóa này"
              className="h-8 px-2.5 rounded-md text-xs font-medium bg-[#0F6CBD] hover:bg-[#115EA3] text-white flex items-center gap-1 transition disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {isRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>Quét 5 CS</span>
            </button>
          </div>
        </div>

        {/* Section B: Chốt Đơn giá Thẩm định & Diễn giải */}
        <div className="p-3 rounded-lg border border-[#0F6CBD]/25 bg-[#EFF6FC]/40 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-800">
              Đơn giá thống nhất (VNĐ)
            </label>
            <div className="flex items-center gap-1.5">
              {lowestPillar && lowestPillar.price !== numericPrice && (
                <button
                  type="button"
                  onClick={() => handleClickPillar({ name: lowestPillar.name, price: lowestPillar.price, detail: "" })}
                  className="h-6 px-2 rounded text-[11px] font-medium bg-[#0F6CBD] hover:bg-[#115EA3] text-white transition flex items-center gap-1 cursor-pointer tabular-nums"
                  title={`Áp dụng mức thấp nhất từ ${lowestPillar.name}`}
                >
                  <Zap className="w-3 h-3" />
                  <span>Thấp nhất: {fmtNum(lowestPillar.price)}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onKeepTrinhPrice(item, origIdx)}
                className="h-6 px-2 rounded text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition flex items-center gap-1 cursor-pointer"
                title="Giữ nguyên đơn giá trình"
              >
                <MinusCircle className="w-3 h-3 text-slate-500" />
                <span>Giữ giá trình</span>
              </button>
            </div>
          </div>

          <div className="relative">
            <input
              type="text"
              value={priceInput}
              onChange={(e) => setPriceInput(fmtNum(parseNum(e.target.value)))}
              className="w-full h-9 pl-3 pr-9 text-sm font-bold text-[#0F548C] bg-white border border-[#0F6CBD]/40 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]/25 focus:border-[#0F6CBD] tabular-nums"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
              ₫
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500">Chênh lệch so với trình:</span>
            <span
              className={`font-semibold tabular-nums ${
                diffUnit < 0
                  ? "text-emerald-600"
                  : diffUnit > 0
                    ? "text-rose-600"
                    : "text-slate-500"
              }`}
            >
              {diffUnit > 0 ? "+" : ""}
              {fmtVnd(diffUnit)} ({diffUnit > 0 ? "+" : ""}
              {diffPct}%)
            </span>
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600 block mb-1">
              Diễn giải / Cơ sở thẩm định
            </label>
            <textarea
              rows={3}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Nhập căn cứ thẩm định giá..."
              className="w-full p-2 text-xs text-slate-800 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#0F6CBD] leading-relaxed"
            />
          </div>

          <button
            type="button"
            onClick={handleSaveManual}
            disabled={saving}
            className="w-full h-8 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>Lưu Đơn Giá & Diễn Giải</span>
          </button>
        </div>

        {/* Section C: 5 Trụ cột dữ liệu đối chiếu (thật từ Backend) */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-semibold text-slate-800">
              5 Trụ cột dữ liệu đối chiếu{" "}
              <span className="font-normal text-[11px] text-slate-400">
                (Click để áp dụng giá)
              </span>
            </h4>
            {loadingEvidence && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>

          <div className="space-y-2">
            {pillarSteps.length === 0 && !loadingEvidence ? (
              <div className="p-3 rounded-md border border-dashed border-slate-200 bg-slate-50/70 text-center text-xs text-slate-500">
                Chưa có chứng cứ 5 cơ sở trên đĩa. Bấm <strong>Quét 5 CS</strong> ở trên hoặc mở <strong>Duyệt Chi Tiết</strong>.
              </div>
            ) : (
              pillarSteps.map((step, idx) => {
                const p = Number(step.price || 0);
                const hasPrice = p > 0;
                const isApplied = hasPrice && Math.round(p) === Math.round(numericPrice);

                if (!hasPrice) {
                  return (
                    <div
                      key={idx}
                      className="p-2.5 rounded-md border border-slate-200/70 bg-slate-50/60 flex items-center justify-between gap-2 opacity-75"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-600">{step.name}</div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5" title={step.detail}>
                          {step.detail || "Chưa có dữ liệu khớp"}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-400 italic shrink-0">Trống</span>
                    </div>
                  );
                }

                return (
                  <div
                    key={idx}
                    onClick={() => handleClickPillar(step)}
                    className={`p-2.5 rounded-md border transition cursor-pointer flex items-center justify-between gap-2 ${
                      isApplied
                        ? "border-[#0F6CBD] bg-[#EFF6FC]/60 ring-1 ring-[#0F6CBD]/20"
                        : "border-slate-200 bg-white hover:border-[#0F6CBD]/50 hover:bg-slate-50/80"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800">{step.name}</div>
                      <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5" title={step.detail}>
                        {step.detail}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-[#0F548C] tabular-nums">
                        {fmtVnd(p)}
                      </div>
                      <span
                        className={`text-[10px] font-medium inline-flex items-center gap-0.5 ${
                          isApplied ? "text-emerald-600" : "text-[#0F6CBD]"
                        }`}
                      >
                        {isApplied ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" /> Đang áp dụng
                          </>
                        ) : (
                          "Áp dụng giá này"
                        )}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Footer Drawer */}
      <div className="h-12 px-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onOpenInspector(origIdx)}
          className="h-8 px-3 rounded-md text-xs font-semibold bg-[#0F6CBD] hover:bg-[#115EA3] text-white transition flex items-center gap-1.5 cursor-pointer"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>Mở Duyệt Chi Tiết (6 Tab)</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenAuditModal(item)}
            className="h-8 px-2.5 rounded-md text-xs font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition flex items-center gap-1 cursor-pointer"
            title="Xem bảng minh bạch 5 cơ sở"
          >
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            <span>Báo cáo</span>
          </button>

          {hasTN && (
            <button
              type="button"
              onClick={() => onExportPdf(itemId)}
              className="h-8 px-2.5 rounded-md text-xs font-medium bg-white hover:bg-rose-50 text-rose-700 border border-slate-200 hover:border-rose-200 transition flex items-center gap-1 cursor-pointer"
              title="Xuất PDF 2 trang cho mục này"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
