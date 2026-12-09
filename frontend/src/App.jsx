import React, { useState, useEffect, useRef, useCallback } from 'react';
import HeaderNav from './components/HeaderNav.jsx';
import StatusBar from './components/StatusBar.jsx';
import MscControlledWorkspace from './components/msc/MscControlledWorkspace.jsx';
import ProjectManagerModal from './components/modals/ProjectManagerModal.jsx';
import MSCConfigModal from './components/modals/MSCConfigModal.jsx';
import SaveAsModal from './components/modals/SaveAsModal.jsx';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import { useToast } from './components/ui/Toast.jsx';

export default function App() {
  const toast = useToast();
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [isSaveAsOpen, setIsSaveAsOpen] = useState(false);
  const [isMscConfigOpen, setIsMscConfigOpen] = useState(false);
  const [mscStatus, setMscStatus] = useState(null);
  const [aiStatus, setAiStatus] = useState(null);
  const excelInputRef = useRef(null);
  const prevMscActiveRef = useRef(null);

  const [activeProjectId, setActiveProjectId] = useState('');
  const [dossierName, setDossierName] = useState('Hồ sơ tra cứu Mua Sắm Công');
  const [dossierStats, setDossierStats] = useState({ totalItems: 0, approvedCount: 0, totalSavings: 0 });
  const [refreshKey, setRefreshKey] = useState(0);

  const fetchActiveProject = useCallback(async () => {
    try {
      const res = await fetch('/api/dossier');
      const data = await res.json();
      if (data && data.dossier_name) {
        setDossierName(data.dossier_name);
      }
      const items = Array.isArray(data?.items) ? data.items : [];
      const approvedCount = items.filter((it) => Number(it.don_gia_thong_nhat || 0) > 0).length;
      const totalSavings = items.reduce((acc, it) => {
        const dgTN = Number(it.don_gia_thong_nhat || 0);
        if (dgTN <= 0) return acc;
        const g = Number(it.gia_tri_giam || 0);
        return acc + (g > 0 ? g : 0);
      }, 0);
      setDossierStats({
        totalItems: items.length,
        approvedCount,
        totalSavings,
      });
    } catch (e) {
      console.error('Lỗi nạp hồ sơ hiện tại:', e);
    }
  }, []);

  const fetchMscStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/msc/status');
      const data = await res.json();
      setMscStatus(data);
      if (prevMscActiveRef.current === true && data && (data.need_login || data.auth_expired || !data.active)) {
        toast.error(data.message || 'Bearer Token Mua Sắm Công đã hết hạn. Vui lòng đăng nhập lại!');
        setIsMscConfigOpen(true);
      }
      prevMscActiveRef.current = Boolean(data?.active);
    } catch (e) {
      console.error('Lỗi kiểm tra Mua Sắm Công:', e);
    }
  }, [toast]);

  const fetchAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/msc/ai-status');
      const data = await res.json();
      setAiStatus(data);
    } catch (e) {
      console.error('Lỗi kiểm tra AI CoArena:', e);
    }
  }, []);

  useEffect(() => {
    fetchActiveProject();
    fetchMscStatus();
    fetchAiStatus();
    const mscTimer = setInterval(fetchMscStatus, 5 * 60 * 1000);
    return () => clearInterval(mscTimer);
  }, [fetchActiveProject, fetchMscStatus, fetchAiStatus]);

  useEffect(() => {
    fetchActiveProject();
  }, [refreshKey, fetchActiveProject]);

  const handleSelectProject = (dossier, filename) => {
    if (dossier) {
      setDossierName(dossier.dossier_name || filename);
      setActiveProjectId(filename);
      setRefreshKey((prev) => prev + 1);
    }
  };

  const handleUploadExcel = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    toast.info(`Đang nạp file Excel: ${file.name}...`);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/import-excel', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (data.success) {
        const cleanName = file.name.replace(/\.[^/.]+$/, '');
        setDossierName(cleanName);
        setRefreshKey((prev) => prev + 1);
        toast.success(`Nạp thành công ${data.count} mục vật tư! Hãy lưu thành dự án mới.`);
        setIsSaveAsOpen(true);
      } else {
        toast.error(`Lỗi nạp Excel: ${data.message}`);
      }
    } catch (err) {
      toast.error(`Lỗi kết nối khi nạp Excel: ${err}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveProject = async () => {
    try {
      const resPush = await fetch('/api/sync/onedrive-push', { method: 'POST' });
      const data = await resPush.json();
      if (data.success) {
        toast.success('Đã lưu hồ sơ thành công và đồng bộ kho OneDrive!');
      } else {
        toast.error(`Lỗi đồng bộ: ${data.message}`);
      }
    } catch (err) {
      toast.error(`Lỗi khi lưu dự án: ${err}`);
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 font-sans">
      <input
        type="file"
        ref={excelInputRef}
        accept=".xlsx, .xls"
        className="hidden"
        onChange={handleUploadExcel}
      />

      <HeaderNav
        dossierName={dossierName}
        onOpenProjects={() => setIsProjectModalOpen(true)}
        onSaveAs={() => setIsSaveAsOpen(true)}
        onSaveProject={handleSaveProject}
        onUploadExcel={() => excelInputRef.current?.click()}
        mscStatus={mscStatus}
        aiStatus={aiStatus}
        onOpenMscConfig={() => setIsMscConfigOpen(true)}
      />

      <main className="flex-1 flex overflow-hidden relative min-h-0">
        <ErrorBoundary title="Đã xảy ra sự cố khi hiển thị giao diện Tra cứu Mua Sắm Công">
          <MscControlledWorkspace
            key={refreshKey}
            mscStatus={mscStatus}
            aiStatus={aiStatus}
            onOpenMscConfig={() => setIsMscConfigOpen(true)}
            onDataChanged={fetchActiveProject}
          />
        </ErrorBoundary>
      </main>

      <StatusBar
        dossierStats={dossierStats}
        mscStatus={mscStatus}
        aiStatus={aiStatus}
        onOpenMscConfig={() => setIsMscConfigOpen(true)}
      />

      <ProjectManagerModal
        isOpen={isProjectModalOpen}
        onClose={() => setIsProjectModalOpen(false)}
        onSelectProject={handleSelectProject}
        activeProjectId={activeProjectId}
      />

      <SaveAsModal
        isOpen={isSaveAsOpen}
        onClose={() => setIsSaveAsOpen(false)}
        currentName={dossierName}
        onSaveSuccess={(newName, projId) => {
          setDossierName(newName);
          setActiveProjectId(projId);
          setRefreshKey((prev) => prev + 1);
        }}
      />

      <MSCConfigModal
        isOpen={isMscConfigOpen}
        onClose={() => setIsMscConfigOpen(false)}
        onStatusUpdated={fetchMscStatus}
      />
    </div>
  );
}
