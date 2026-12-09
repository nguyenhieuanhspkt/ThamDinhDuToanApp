import React, { useState, useRef, useEffect } from "react";
import {
  Globe,
  FolderOpen,
  Bookmark,
  Save,
  Download,
  Upload,
  FileSpreadsheet,
  ChevronDown,
  FileText,
  Sparkles,
} from "lucide-react";
import { useToast } from "./ui/Toast";

export default function HeaderNav({
  dossierName,
  onOpenProjects,
  onSaveAs,
  onSaveProject,
  onUploadExcel,
  mscStatus,
  aiStatus,
  onOpenMscConfig,
}) {
  const toast = useToast();
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingExec, setExportingExec] = useState(false);
  const exportMenuRef = useRef(null);

  const isMscOk = Boolean(mscStatus?.active);
  const isAiOk = Boolean(aiStatus?.ready);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const exportExecutiveReport = async () => {
    setExportMenuOpen(false);
    setExportingExec(true);
    try {
      const res = await fetch("/api/export-executive-report");
      if (!res.ok) throw new Error("Không thể xuất báo cáo trình Lãnh đạo");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "Bao_Cao_Tham_Dinh_Trinh_Lanh_Dao.xlsx";
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success("Xuất Bản Trình Lãnh Đạo thành công!");
    } catch (e) {
      toast.error("Lỗi xuất Bản Trình Lãnh Đạo: " + e.message);
    } finally {
      setExportingExec(false);
    }
  };

  return (
    <header className="h-11 bg-[#0f172a] text-slate-100 px-3.5 shrink-0 border-b border-slate-800 z-30 flex items-center justify-between gap-3 select-none">
      {/* Trái: Brand riêng cho nhánh Tra cứu Mua Sắm Công + Hồ sơ */}
      <div className="flex items-center gap-2.5 min-w-0 shrink">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-md bg-[#0F6CBD] flex items-center justify-center text-white shadow-xs">
            <Globe className="w-4 h-4" />
          </div>
          <div className="leading-tight">
            <div className="text-[12px] font-bold tracking-tight text-white flex items-center gap-1.5">
              <span>Tra Cứu Mua Sắm Công (e-GP)</span>
              <span className="hidden md:inline px-1.5 py-0 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30 text-[9.5px] font-semibold">
                Có kiểm soát · CoArena AI
              </span>
            </div>
            <div className="text-[10px] text-slate-400 font-medium hidden sm:block">
              Chỉ tra cứu cơ sở Mua sắm công từng vật tư
            </div>
          </div>
        </div>

        <span className="text-slate-600 text-xs shrink-0">/</span>

        <button
          type="button"
          onClick={onOpenProjects}
          className="flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-slate-800/80 transition min-w-0 max-w-[220px] lg:max-w-[300px] cursor-pointer group"
          title={`Hồ sơ đang mở: ${dossierName || "Chưa đặt tên"} — Bấm để đổi dự án`}
        >
          <FolderOpen className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-400 shrink-0 transition" />
          <span className="text-xs font-semibold text-slate-200 group-hover:text-white truncate">
            {dossierName || "Chưa chọn hồ sơ"}
          </span>
        </button>
      </div>

      {/* Phải: Trạng thái nhanh CoArena + MSC WebView + Thao tác Hồ sơ & Excel */}
      <div className="flex items-center gap-1.5 shrink-0 text-xs">
        <span
          className={`hidden xl:inline-flex h-7 px-2.5 rounded-md border items-center gap-1.5 text-[11px] font-medium ${
            isAiOk
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-rose-500/15 border-rose-500/30 text-rose-300"
          }`}
          title={aiStatus?.message || "Trạng thái AI CoArena"}
        >
          <Sparkles className="w-3 h-3" />
          <span>{isAiOk ? `CoArena: Sẵn sàng` : "CoArena: Thiếu key"}</span>
        </span>

        <button
          type="button"
          onClick={onOpenMscConfig}
          className={`h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[11px] font-semibold transition cursor-pointer ${
            isMscOk
              ? "bg-slate-800 hover:bg-slate-700 border-slate-700 text-emerald-300"
              : "bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/40 text-rose-200"
          }`}
          title={mscStatus?.message || "Cấu hình Bearer / Đăng nhập WebView Mua Sắm Công"}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${isMscOk ? "bg-emerald-400" : "bg-rose-400"}`} />
          <span>{isMscOk ? `e-GP: ${mscStatus?.username || "200 OK"}` : "Đăng nhập e-GP"}</span>
        </button>

        <span className="h-4 w-px bg-slate-800 mx-0.5" />

        <button
          type="button"
          onClick={onSaveAs}
          className="h-7 px-2.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-800 hover:border-slate-700 flex items-center gap-1.5 font-medium transition cursor-pointer"
          title="Lưu thành dự án mới (Save As)"
        >
          <Bookmark className="w-3.5 h-3.5 text-slate-400" />
          <span className="hidden lg:inline">Lưu mới</span>
        </button>

        <button
          type="button"
          onClick={onSaveProject}
          className="h-7 px-2.5 rounded-md text-slate-200 hover:text-white bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 flex items-center gap-1.5 font-semibold transition cursor-pointer"
          title="Lưu nhanh & đồng bộ OneDrive"
        >
          <Save className="w-3.5 h-3.5 text-blue-400" />
          <span>Lưu</span>
        </button>

        <button
          type="button"
          onClick={onUploadExcel}
          className="h-7 px-2.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-semibold flex items-center gap-1.5 transition cursor-pointer"
          title="Nạp file Excel dự toán mới"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Nạp Excel</span>
        </button>

        <div className="relative" ref={exportMenuRef}>
          <button
            type="button"
            onClick={() => setExportMenuOpen((prev) => !prev)}
            disabled={exportingExec}
            className="h-7 px-2.5 rounded-md bg-[#0F6CBD] hover:bg-[#115EA3] text-white font-semibold flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-60"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{exportingExec ? "Đang xuất..." : "Xuất Excel"}</span>
            <ChevronDown className="w-3.5 h-3.5 opacity-80" />
          </button>

          {exportMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-slate-900 border border-slate-700/90 shadow-2xl py-1.5 z-50 text-xs">
              <a
                href="/api/export-excel"
                onClick={() => setExportMenuOpen(false)}
                className="flex items-center gap-2.5 px-3.5 py-2 text-slate-200 hover:bg-slate-800 hover:text-white transition"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <div className="font-semibold">Bảng Thẩm Định Dự Toán</div>
                  <div className="text-[10px] text-slate-400">Xuất file Excel chi tiết đầy đủ</div>
                </div>
              </a>

              <button
                type="button"
                onClick={exportExecutiveReport}
                className="w-full text-left flex items-center gap-2.5 px-3.5 py-2 text-slate-200 hover:bg-slate-800 hover:text-white transition cursor-pointer"
              >
                <FileText className="w-4 h-4 text-blue-400 shrink-0" />
                <div>
                  <div className="font-semibold">Bản Trình Lãnh Đạo</div>
                  <div className="text-[10px] text-slate-400">Báo cáo tổng hợp & đối soát giảm</div>
                </div>
              </button>

              <div className="my-1 border-t border-slate-800" />

              <a
                href="/api/download-template"
                onClick={() => setExportMenuOpen(false)}
                className="flex items-center gap-2.5 px-3.5 py-2 text-slate-300 hover:bg-slate-800 hover:text-white transition"
              >
                <Download className="w-4 h-4 text-slate-400 shrink-0" />
                <div>
                  <div className="font-medium">Tải Mẫu Excel 13 Cột</div>
                  <div className="text-[10px] text-slate-500">Biểu mẫu chuẩn để nạp dự toán</div>
                </div>
              </a>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
