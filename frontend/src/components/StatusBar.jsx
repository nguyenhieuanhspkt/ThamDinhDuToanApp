import React, { useState, useEffect, useCallback } from "react";
import {
  Globe,
  Database,
  Cloud,
  Download,
  FolderOpen,
  CheckCircle2,
  Layers,
  TrendingDown,
} from "lucide-react";
import { useToast } from "./ui/Toast";

function formatVndCompact(value) {
  const num = Number(value || 0);
  if (!num) return "0 đ";
  if (Math.abs(num) >= 1e9) {
    return `${(num / 1e9).toFixed(2)} tỷ`;
  }
  if (Math.abs(num) >= 1e6) {
    return `${(num / 1e6).toFixed(1)} tr`;
  }
  return `${Math.round(num).toLocaleString("vi-VN")} đ`;
}

export default function StatusBar({
  dossierStats,
  erpStatus,
  onOpenErpConfig,
  imisStatus,
  onOpenImisConfig,
  mscStatus,
  onOpenMscConfig,
}) {
  const toast = useToast();
  const [oneDriveStatus, setOneDriveStatus] = useState(null);
  const [isSyncingOneDrive, setIsSyncingOneDrive] = useState(false);
  const [isPullingOneDrive, setIsPullingOneDrive] = useState(false);

  const isErpOk = Boolean(erpStatus?.is_configured && erpStatus?.file_exists !== false);
  const isImisOk = Boolean(imisStatus?.is_connected);
  const isMscOk = Boolean(mscStatus?.active);

  const fetchOneDriveStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/sync/onedrive-status");
      if (res.ok) {
        setOneDriveStatus(await res.json());
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    fetchOneDriveStatus();
    const timer = setInterval(fetchOneDriveStatus, 30000);
    return () => clearInterval(timer);
  }, [fetchOneDriveStatus]);

  const handleManualOneDrivePush = async () => {
    setIsSyncingOneDrive(true);
    try {
      const res = await fetch("/api/sync/onedrive-push", { method: "POST" });
      const data = await res.json();
      if (data.success) {
        if (data.synced_count > 0) {
          toast.success(
            `Đã đồng bộ ${data.synced_count} tệp mới sang OneDrive EVN Cache!`,
          );
        } else {
          toast.success(
            `Dữ liệu OneDrive đã là mới nhất (${data.total_files || 0} tệp trùng khớp).`,
          );
        }
        fetchOneDriveStatus();
      } else {
        toast.error("Lỗi đồng bộ OneDrive: " + (data.message || ""));
      }
    } catch (e) {
      toast.error("Lỗi kết nối máy chủ");
    } finally {
      setIsSyncingOneDrive(false);
    }
  };

  const handleManualOneDrivePull = async () => {
    if (
      !window.confirm(
        "Bạn có chắc chắn muốn tải lại dữ liệu từ OneDrive Cache về máy không? Thao tác này sẽ cập nhật lại dữ liệu hiện tại.",
      )
    ) {
      return;
    }
    setIsPullingOneDrive(true);
    try {
      const res = await fetch("/api/sync/onedrive-pull", { method: "POST" });
      const data = await res.json();
      if (data.success) {
        toast.success(
          data.message || "Đã nạp dữ liệu từ OneDrive Cache thành công!",
        );
        window.location.reload();
      } else {
        toast.error("Lỗi nạp dữ liệu: " + (data.message || ""));
      }
    } catch (e) {
      toast.error("Lỗi kết nối máy chủ");
    } finally {
      setIsPullingOneDrive(false);
    }
  };

  const handleOpenOneDriveFolder = async () => {
    const folderPath =
      oneDriveStatus?.target_dir ||
      "D:\\OneDrive_Hieuna\\OneDrive - EVN\\Hiếu\\ThamDinhDuToanAppCache";
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(folderPath);
      }
    } catch (e) {
      console.warn("Clipboard write error:", e);
    }

    try {
      const res = await fetch("/api/sync/onedrive-open", { method: "POST" });
      const data = await res.json();
      const targetPath = data.path || folderPath;
      if (data.success) {
        toast.success(`Đã mở thư mục OneDrive trong Explorer:\n${targetPath}`);
      } else {
        toast.error("Lỗi mở thư mục: " + (data.message || ""));
      }
    } catch (e) {
      toast.success(`Đã copy đường dẫn OneDrive vào Clipboard:\n${folderPath}`);
    }
  };

  const totalItems = dossierStats?.totalItems || 0;
  const approvedCount = dossierStats?.approvedCount || 0;
  const totalSavings = dossierStats?.totalSavings || 0;

  return (
    <footer className="h-7 shrink-0 bg-slate-100 border-t border-slate-200/90 px-3 flex items-center justify-between text-[11px] text-slate-600 select-none z-20">
      {/* Trái: Tổng quan tiến độ hồ sơ (tabular-nums) */}
      <div className="flex items-center gap-3 min-w-0">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 tabular-nums shrink-0">
          <Layers className="w-3 h-3 text-slate-400" />
          <span>{totalItems} mục</span>
        </span>

        <span className="h-3 w-px bg-slate-300" />

        <span
          className="inline-flex items-center gap-1 font-medium text-slate-600 tabular-nums shrink-0"
          title="Số mục đã có đơn giá thống nhất"
        >
          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
          <span>
            Đã duyệt: <strong className="text-slate-800">{approvedCount}/{totalItems}</strong>
          </span>
        </span>

        {totalSavings > 0 && (
          <>
            <span className="h-3 w-px bg-slate-300 hidden sm:inline-block" />
            <span
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 font-semibold tabular-nums"
              title={`Tổng giá trị tiết kiệm: ${Math.round(totalSavings).toLocaleString("vi-VN")} đ`}
            >
              <TrendingDown className="w-3 h-3 text-emerald-600" />
              Tiết kiệm: {formatVndCompact(totalSavings)}
            </span>
          </>
        )}
      </div>

      {/* Phải: Trạng thái hạ tầng (Badge Tint sạch) + OneDrive Sync */}
      <div className="flex items-center gap-1.5">
        {/* Pill 1: MSC e-GP */}
        <button
          type="button"
          onClick={onOpenMscConfig}
          className={`h-5 px-2 rounded flex items-center gap-1.5 font-medium transition cursor-pointer tabular-nums ${
            isMscOk
              ? "bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700"
              : "bg-rose-500/12 hover:bg-rose-500/20 text-rose-700 font-semibold"
          }`}
          title={
            mscStatus?.message ||
            "Bấm để đăng nhập WebView hoặc cập nhật Bearer Token Mua Sắm Công (e-GP)"
          }
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isMscOk ? "bg-emerald-500" : "bg-rose-500"
            }`}
          />
          <Globe className="w-3 h-3 opacity-80" />
          <span>
            {isMscOk
              ? `MSC${mscStatus?.remaining_str ? ` · ${mscStatus.remaining_str}` : ": 200 OK"}`
              : "MSC: Cần đăng nhập"}
          </span>
        </button>

        {/* Pill 2: EVN IMIS */}
        <button
          type="button"
          onClick={onOpenImisConfig}
          className={`h-5 px-2 rounded flex items-center gap-1.5 font-medium transition cursor-pointer ${
            isImisOk
              ? "bg-slate-200/70 hover:bg-slate-200 text-slate-700"
              : "bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 font-semibold"
          }`}
          title={imisStatus?.message || "Bấm để kiểm tra / đăng nhập Token API EVN IMIS"}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isImisOk ? "bg-emerald-500" : "bg-amber-500"
            }`}
          />
          <Database className="w-3 h-3 opacity-75" />
          <span>{isImisOk ? "IMIS" : "IMIS: Mất kết nối"}</span>
        </button>

        {/* Pill 3: ERP 13 cột */}
        <button
          type="button"
          onClick={onOpenErpConfig}
          className={`h-5 px-2 rounded flex items-center gap-1.5 font-medium transition cursor-pointer tabular-nums ${
            isErpOk
              ? "bg-slate-200/70 hover:bg-slate-200 text-slate-700"
              : "bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 font-semibold"
          }`}
          title="Bấm để cấu hình CSDL Kế toán ERP 13 cột"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isErpOk ? "bg-emerald-500" : "bg-amber-500"
            }`}
          />
          <span>
            {isErpOk
              ? `ERP: ${(erpStatus?.record_count || 0).toLocaleString("vi-VN")} HĐ`
              : "ERP: Chưa cấu hình"}
          </span>
        </button>

        <span className="h-3 w-px bg-slate-300 mx-0.5" />

        {/* Cụm OneDrive Sync gọn */}
        <div className="flex items-center rounded border border-slate-300/80 bg-white overflow-hidden h-5">
          <button
            type="button"
            onClick={handleManualOneDrivePush}
            disabled={isSyncingOneDrive}
            className="h-full px-2 hover:bg-blue-50 text-slate-700 hover:text-blue-700 flex items-center gap-1 transition cursor-pointer border-r border-slate-200 tabular-nums"
            title="Đẩy dữ liệu lên OneDrive Cache"
          >
            <Cloud
              className={`w-3 h-3 ${
                oneDriveStatus?.available ? "text-blue-500" : "text-slate-400"
              } ${isSyncingOneDrive ? "animate-spin" : ""}`}
            />
            <span>
              {isSyncingOneDrive
                ? "Sync..."
                : oneDriveStatus?.last_synced
                  ? `OneDrive ${oneDriveStatus.last_synced.slice(11, 16)}`
                  : "OneDrive"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleManualOneDrivePull}
            disabled={isPullingOneDrive}
            className="h-full px-1.5 hover:bg-blue-50 text-slate-600 hover:text-blue-700 flex items-center gap-1 transition cursor-pointer border-r border-slate-200"
            title="Kéo toàn bộ dữ liệu từ OneDrive Cache về ứng dụng"
          >
            <Download
              className={`w-3 h-3 ${isPullingOneDrive ? "animate-bounce text-blue-600" : ""}`}
            />
            <span className="hidden lg:inline">{isPullingOneDrive ? "Kéo..." : "Kéo về"}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenOneDriveFolder}
            className="h-full px-1.5 hover:bg-blue-50 text-slate-600 hover:text-blue-700 flex items-center transition cursor-pointer"
            title="Mở thư mục OneDrive Cache trong File Explorer"
          >
            <FolderOpen className="w-3 h-3" />
          </button>
        </div>
      </div>
    </footer>
  );
}
