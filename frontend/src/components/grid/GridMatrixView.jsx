import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Search,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Zap,
  ChevronDown,
  FolderKanban,
  Calendar,
  X,
} from "lucide-react";
import AuditProgressModal from "../modals/AuditProgressModal.jsx";
import ItemDetailDrawer from "./ItemDetailDrawer.jsx";
import { buildCompletedAuditSteps } from "../../utils/evidenceAdapter.js";
import { computeTimeDelta, getDefaultMscKeyword } from "../inspector/utils/keywordHelpers.js";
import { useToast } from "../ui/Toast.jsx";

const EVIDENCE_PILLARS = [
  { key: "has_quotes", label: "BG", title: "Cơ sở 1: Báo giá gốc (PDF)" },
  { key: "has_erp", label: "ERP", title: "Cơ sở 2: Lịch sử ERP Vĩnh Tân 4" },
  { key: "has_imis", label: "IMIS", title: "Cơ sở 3: Dữ liệu EVN IMIS" },
  { key: "has_msc", label: "MSC", title: "Cơ sở 4: Mua sắm công e-GP" },
  { key: "has_ecom", label: "TMĐT", title: "Cơ sở 5: Tham khảo TMĐT / Web" },
];

function fmt(val) {
  if (!val && val !== 0) return "—";
  return Math.round(Number(val)).toLocaleString("vi-VN");
}

function fmtVnd(val) {
  if (!val && val !== 0) return "—";
  return `${Math.round(Number(val)).toLocaleString("vi-VN")} ₫`;
}

function extractDefaultKeyword(it) {
  if (it.search_keyword) return it.search_keyword;
  const raw = (it.part_no || "") + " " + (it.ten_vt || "");
  const match = raw.match(/(?:Partno|Part\s*No|Model|Mã)[\s:]*([A-Za-z0-9\-_]{3,20})/i);
  if (match && match[1]) return match[1].trim();
  const match2 = raw.match(/\b[A-Z0-9]{3,10}(?:[\-_/]\s*[A-Z0-9]{2,10})+\b/);
  if (match2) return match2[0].trim();
  const clean = (it.ten_vt || "").replace(/[\-:;]/g, " ").trim();
  const words = clean.split(/\s+/);
  return words.slice(0, 4).join(" ") || (it.ten_vt || "").slice(0, 30);
}

function computeStatsFromList(list) {
  let total_trinh = 0;
  let total_thong_nhat = 0;
  let total_giam_tru = 0;

  list.forEach((it) => {
    const sl = parseFloat(it.so_luong) || 1;
    const dgTrinh = parseFloat(it.don_gia_trinh) || 0;
    const ttTrinh = parseFloat(it.thanh_tien_trinh) || sl * dgTrinh || 0;
    total_trinh += ttTrinh;

    const dgTN = parseFloat(it.don_gia_thong_nhat) || 0;
    const hasTN = dgTN > 0;
    const ttTN = hasTN ? parseFloat(it.thanh_tien_thong_nhat) || sl * dgTN : ttTrinh;
    total_thong_nhat += ttTN;

    if (hasTN && dgTrinh > dgTN) {
      total_giam_tru += (dgTrinh - dgTN) * sl;
    }
  });

  return {
    total_items: list.length,
    total_trinh,
    total_thong_nhat,
    total_giam_tru,
  };
}

function extractEvidenceDateDelta(it) {
  const danhGia = it.danh_gia_ttd || "";
  let rawDate = it.ngay_ky_hd || it.ngay_bao_gia || it.ngayChungTu || it.ngay_hd || "";
  if (!rawDate) {
    const dateMatch = danhGia.match(/(?:ngày|ký ngày|vào ngày)\s*(\d{1,2}[\/\.\-]\d{1,2}[\/\.\-]\d{4})/i);
    if (dateMatch) {
      rawDate = dateMatch[1];
    } else {
      const yearMatch = danhGia.match(/(?:năm\s*|\/)(\d{4})/i);
      if (yearMatch && parseInt(yearMatch[1], 10) >= 2015 && parseInt(yearMatch[1], 10) <= 2026) {
        rawDate = `01/01/${yearMatch[1]}`;
      }
    }
  }
  return computeTimeDelta(rawDate);
}

export default function GridMatrixView({ onSelectInspectorItem, onDataChanged }) {
  const toast = useToast();

  const [items, setItems] = useState([]);
  const [stats, setStats] = useState({
    total_items: 0,
    total_trinh: 0,
    total_thong_nhat: 0,
    total_giam_tru: 0,
  });
  const [evidenceStatus, setEvidenceStatus] = useState({});
  const [itemKeywords, setItemKeywords] = useState({});

  // Bộ lọc & sắp xếp thống nhất
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState("all"); // 'all' | 'savings' | 'saved' | 'unsaved'
  const [onlyOver12M, setOnlyOver12M] = useState(false);
  const [groupByPycvt, setGroupByPycvt] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState(new Set());
  const [sortBy, setSortBy] = useState("stt"); // 'stt' | 'diffDesc' | 'dgTrinhDesc' | 'dgTrinhAsc' | 'totalDesc'

  // Ngăn kéo chi tiết trượt bên phải (Drawer)
  const [activeDrawerItemId, setActiveDrawerItemId] = useState(null);

  // Tiến trình quét 5 cơ sở
  const [runningItemIds, setRunningItemIds] = useState(new Set());
  const [runningAllPillars, setRunningAllPillars] = useState(false);
  const [batchProgress, setBatchProgress] = useState({
    isOpen: false,
    status: "idle",
    current: 0,
    total: 0,
    percent: 0,
    current_item: "",
    elapsed_seconds: 0,
    message: "",
    exact_match_count: 0,
    spec_exclusion_count: 0,
    total_savings: 0,
  });

  // Modal Báo cáo minh bạch 5 cơ sở
  const [auditModal, setAuditModal] = useState({
    isOpen: false,
    item: null,
    keyword: "",
    erpKeyword: "",
    status: "running",
    activeStep: 1,
    auditData: null,
    isFromCache: false,
  });

  const fetchEvidenceStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/evidence/all-status");
      if (res.ok) {
        const data = await res.json();
        // API trả về { success, status_map, total_items }
        setEvidenceStatus(data?.status_map || data || {});
      }
    } catch (e) {
      console.error("Lỗi fetch evidence status:", e);
    }
  }, []);

  const fetchGridData = useCallback(async () => {
    try {
      const res = await fetch("/api/dossier");
      const data = await res.json();
      const list = data.items || [];
      setItems(list);
      setStats(computeStatsFromList(list));

      const kwMap = {};
      list.forEach((it, idx) => {
        const idKey = it.id || idx + 1;
        kwMap[idKey] = it.search_keyword || extractDefaultKeyword(it);
      });
      setItemKeywords(kwMap);
      fetchEvidenceStatus();
    } catch (e) {
      console.error("Lỗi fetch grid data:", e);
    }
  }, [fetchEvidenceStatus]);

  useEffect(() => {
    fetchGridData();
  }, [fetchGridData]);

  const isItemSaved = useCallback(
    (it, origIdx) => {
      const itemId = it.id || origIdx + 1;
      const st = evidenceStatus[String(itemId)];
      return Boolean(st?.has_syn || (it.danh_gia_ttd && it.danh_gia_ttd.trim().length > 0));
    },
    [evidenceStatus],
  );

  const hasItemSavings = useCallback((it) => {
    const dgT = parseFloat(it.don_gia_trinh) || 0;
    const dgTN = parseFloat(it.don_gia_thong_nhat) || 0;
    return dgTN > 0 && dgT > dgTN;
  }, []);

  // Số đếm cho KPI & Filter Tabs
  const counts = useMemo(() => {
    let saved = 0;
    let savings = 0;
    items.forEach((it, idx) => {
      if (isItemSaved(it, idx)) saved++;
      if (hasItemSavings(it)) savings++;
    });
    return {
      all: items.length,
      saved,
      unsaved: items.length - saved,
      savings,
    };
  }, [items, isItemSaved, hasItemSavings]);

  const savedPct = counts.all > 0 ? (counts.saved / counts.all) * 100 : 0;

  // Lọc & sắp xếp danh sách
  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items
      .map((it, origIdx) => ({ it, origIdx, itemId: it.id || origIdx + 1 }))
      .filter(({ it, origIdx }) => {
        if (filterTab === "saved" && !isItemSaved(it, origIdx)) return false;
        if (filterTab === "unsaved" && isItemSaved(it, origIdx)) return false;
        if (filterTab === "savings") {
          if (!hasItemSavings(it)) return false;
          if (onlyOver12M && !extractEvidenceDateDelta(it).isOver12Months) return false;
        }
        if (q) {
          const hay = [
            it.ten_vt,
            it.thong_so_kt,
            it.ma_vt,
            it.pycvt,
            it.part_no,
            it.hang_sx,
            it.co_so_thong_nhat,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    list.sort((a, b) => {
      const slA = parseFloat(a.it.so_luong) || 1;
      const slB = parseFloat(b.it.so_luong) || 1;
      const dgTrinhA = parseFloat(a.it.don_gia_trinh) || 0;
      const dgTrinhB = parseFloat(b.it.don_gia_trinh) || 0;
      const dgTnA = parseFloat(a.it.don_gia_thong_nhat) || 0;
      const dgTnB = parseFloat(b.it.don_gia_thong_nhat) || 0;

      if (sortBy === "diffDesc") {
        const savA = dgTnA > 0 && dgTrinhA > dgTnA ? (dgTrinhA - dgTnA) * slA : 0;
        const savB = dgTnB > 0 && dgTrinhB > dgTnB ? (dgTrinhB - dgTnB) * slB : 0;
        if (savB !== savA) return savB - savA;
      } else if (sortBy === "dgTrinhDesc") {
        if (dgTrinhB !== dgTrinhA) return dgTrinhB - dgTrinhA;
      } else if (sortBy === "dgTrinhAsc") {
        if (dgTrinhA !== dgTrinhB) return dgTrinhA - dgTrinhB;
      } else if (sortBy === "totalDesc") {
        const ttA = (dgTnA > 0 ? dgTnA : dgTrinhA) * slA;
        const ttB = (dgTnB > 0 ? dgTnB : dgTrinhB) * slB;
        if (ttB !== ttA) return ttB - ttA;
      }
      return (a.it.stt || a.origIdx + 1) - (b.it.stt || b.origIdx + 1);
    });

    return list;
  }, [items, searchQuery, filterTab, onlyOver12M, sortBy, isItemSaved, hasItemSavings]);

  const groupedVisibleItems = useMemo(() => {
    if (!groupByPycvt) return { "Tất cả": visibleItems };
    return visibleItems.reduce((acc, entry) => {
      const key = (entry.it.pycvt || "").trim() || "Chưa phân loại PYCVT";
      if (!acc[key]) acc[key] = [];
      acc[key].push(entry);
      return acc;
    }, {});
  }, [visibleItems, groupByPycvt]);

  const toggleGroupCollapse = (key) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Đồng bộ 1 item đã sửa lên server
  const persistUpdatedItems = useCallback(
    async (updatedItems) => {
      setItems(updatedItems);
      setStats(computeStatsFromList(updatedItems));
      try {
        const res = await fetch("/api/dossier");
        if (res.ok) {
          const dData = await res.json();
          dData.items = updatedItems;
          await fetch("/api/dossier", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(dData),
          });
          if (onDataChanged) onDataChanged();
        }
      } catch (e) {
        console.error("Lỗi đồng bộ hồ sơ lên server:", e);
      }
    },
    [onDataChanged],
  );

  const handleApplyPrice = async (item, origIdx, patch) => {
    const itemId = item.id || origIdx + 1;
    const sl = parseFloat(item.so_luong) || 1;
    const dgTrinh = parseFloat(item.don_gia_trinh) || 0;
    const newPrice = parseFloat(patch.don_gia_thong_nhat) || 0;
    const newTT = newPrice > 0 ? sl * newPrice : sl * dgTrinh;
    const newSaving = newPrice > 0 && dgTrinh > newPrice ? (dgTrinh - newPrice) * sl : 0;

    const updatedItems = items.map((it, idx) => {
      const thisId = it.id || idx + 1;
      if (thisId !== itemId) return it;
      return {
        ...it,
        don_gia_thong_nhat: newPrice,
        thanh_tien_thong_nhat: newTT,
        gia_tri_giam: newSaving,
        co_so_thong_nhat: patch.co_so_thong_nhat ?? it.co_so_thong_nhat,
        y_kien_tham_dinh: patch.y_kien_tham_dinh ?? it.y_kien_tham_dinh,
        danh_gia_ttd: patch.y_kien_tham_dinh || it.danh_gia_ttd,
      };
    });

    await persistUpdatedItems(updatedItems);
    toast.success(`Đã cập nhật đơn giá ${fmtVnd(newPrice)} cho mục #${item.stt || origIdx + 1}`);
  };

  const handleKeepTrinhPrice = async (item, origIdx) => {
    const dgTrinh = parseFloat(item.don_gia_trinh) || 0;
    await handleApplyPrice(item, origIdx, {
      don_gia_thong_nhat: dgTrinh,
      co_so_thong_nhat: "Thẩm định: Giữ theo Đơn giá trình (Người dùng xác nhận)",
      y_kien_tham_dinh: `Xác nhận giữ nguyên đơn giá trình ${fmtVnd(dgTrinh)}.`,
    });
  };

  const handleKeywordChange = (itemId, val) => {
    setItemKeywords((prev) => ({ ...prev, [itemId]: val }));
    fetch(`/api/items/${itemId}/update-keyword`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword: val }),
    }).catch(console.error);
  };

  const handleExportPdf = (itemId) => {
    window.location.href = `/api/items/${itemId}/export-pdf`;
  };

  // Quét 5 cơ sở cho 1 mục
  const handleRun5Pillars = async (itemId, openModal = true, forceRefresh = false) => {
    const it = items.find((x) => x.id === itemId) || items[itemId - 1];
    if (!it) return;

    const generalKw = itemKeywords[itemId] || extractDefaultKeyword(it);
    const erpKw =
      it?.ma_vt && it.ma_vt.trim() !== "" && !it.ma_vt.toLowerCase().includes("chưa")
        ? it.ma_vt
        : generalKw;

    if (!forceRefresh) {
      try {
        const resEvCheck = await fetch(`/api/evidence/get?item_id=${itemId}&_t=${Date.now()}`);
        if (resEvCheck.ok) {
          const evData = await resEvCheck.json();
          const ev = evData.evidence || {};
          const hasExisting =
            evData.success &&
            (ev.quotes || ev.erp || ev.imis || ev.muasamcong || ev.ecom || ev.synthesis);
          if (hasExisting) {
            const completedAuditData = {
              item_id: itemId,
              keyword_used: generalKw,
              result: {
                don_gia_trinh: it.don_gia_trinh,
                don_gia_thong_nhat: it.don_gia_thong_nhat || it.don_gia_trinh,
                thanh_tien_thong_nhat: it.thanh_tien_thong_nhat,
                gia_tri_giam: it.gia_tri_giam || 0,
              },
              synthesis: ev.synthesis || {},
              steps: buildCompletedAuditSteps(ev, it),
              is_from_cache: true,
            };
            if (openModal) {
              setAuditModal({
                isOpen: true,
                item: it,
                keyword: generalKw,
                erpKeyword: erpKw,
                status: "completed",
                activeStep: 6,
                auditData: completedAuditData,
                isFromCache: true,
              });
            }
            return;
          }
        }
      } catch (err) {
        console.warn("DataGuard check error:", err);
      }
    }

    setRunningItemIds((prev) => new Set(prev).add(itemId));
    if (openModal) {
      setAuditModal({
        isOpen: true,
        item: it,
        keyword: generalKw,
        erpKeyword: erpKw,
        status: "running",
        activeStep: 1,
        auditData: null,
        isFromCache: false,
      });
    }

    const liveEv = {};
    try {
      setAuditModal((prev) => ({ ...prev, activeStep: 1 }));
      const resQuotes = await fetch("/api/quotes/match-item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_id: itemId, item: it, keyword: generalKw }),
      });
      liveEv.quotes = await resQuotes.json();
      await fetch(`/api/items/${itemId}/evidence/quotes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(liveEv.quotes),
      });

      setAuditModal((prev) => ({ ...prev, activeStep: 2 }));
      const resErp = await fetch("/api/erp/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword: erpKw, item: it, dg_trinh: it.don_gia_trinh }),
      });
      liveEv.erp = await resErp.json();
      await fetch(`/api/items/${itemId}/evidence/erp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(liveEv.erp),
      });

      setAuditModal((prev) => ({ ...prev, activeStep: 3 }));
      const resImis = await fetch("/api/imis/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword: generalKw, item: it, dg_trinh: it.don_gia_trinh }),
      });
      liveEv.imis = await resImis.json();
      await fetch(`/api/items/${itemId}/evidence/imis`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(liveEv.imis),
      });

      setAuditModal((prev) => ({ ...prev, activeStep: 4 }));
      const mscKw = getDefaultMscKeyword(it, itemKeywords[itemId]);
      const resMsc = await fetch("/api/msc/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword: mscKw || generalKw, item: it, save_evidence: true }),
      });
      liveEv.muasamcong = await resMsc.json();

      setAuditModal((prev) => ({ ...prev, activeStep: 5 }));
      const resSyn = await fetch(`/api/items/${itemId}/run-ai-synthesis`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const synData = await resSyn.json();
      liveEv.synthesis = synData?.synthesis || synData;

      const resEv = await fetch(`/api/evidence/get?item_id=${itemId}&_t=${Date.now()}`);
      const evData = await resEv.json();
      await fetchGridData();
      if (onDataChanged) onDataChanged();

      const ev = { ...liveEv, ...(evData.evidence || {}) };
      if (openModal) {
        setAuditModal((prev) => ({
          ...prev,
          status: "completed",
          activeStep: 6,
          auditData: {
            item_id: itemId,
            keyword_used: generalKw,
            result: {
              don_gia_trinh: it.don_gia_trinh,
              don_gia_thong_nhat: it.don_gia_thong_nhat || it.don_gia_trinh,
              thanh_tien_thong_nhat: it.thanh_tien_thong_nhat,
              gia_tri_giam: it.gia_tri_giam || 0,
            },
            synthesis: ev.synthesis || {},
            steps: buildCompletedAuditSteps(ev, it),
          },
          item: it,
        }));
      }
    } catch (e) {
      console.error("Lỗi quét 5 cơ sở:", e);
      if (openModal) setAuditModal((prev) => ({ ...prev, status: "error" }));
    } finally {
      setRunningItemIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  };

  // Quét nhanh toàn bộ danh mục đa luồng
  const handleRunAll5Pillars = async () => {
    setRunningAllPillars(true);
    setBatchProgress({
      isOpen: true,
      status: "running",
      current: 0,
      total: items.length,
      percent: 0,
      current_item: "Khởi động đối soát kỹ thuật đa luồng trên Server...",
      elapsed_seconds: 0,
      message: "Đang kết nối Fast Server Pipeline...",
      exact_match_count: 0,
      spec_exclusion_count: 0,
      total_savings: 0,
    });

    try {
      const startRes = await fetch("/api/pipeline/run-all-fast", { method: "POST" });
      const startData = await startRes.json();
      if (!startData.success && startData.status !== "running") {
        setBatchProgress((prev) => ({
          ...prev,
          status: "error",
          message: startData.message || "Lỗi khởi chạy tiến trình",
        }));
        setRunningAllPillars(false);
        return;
      }

      const pollInterval = setInterval(async () => {
        try {
          const progRes = await fetch("/api/pipeline/progress");
          const progData = await progRes.json();
          if (progData.success && progData.progress) {
            const p = progData.progress;
            setBatchProgress((prev) => ({
              ...prev,
              status: p.status,
              current: p.current,
              total: p.total,
              percent: p.percent,
              current_item: p.current_item,
              elapsed_seconds: p.elapsed_seconds,
              message: p.message,
              exact_match_count: p.exact_match_count || 0,
              spec_exclusion_count: p.spec_exclusion_count || 0,
              total_savings: p.total_savings || 0,
            }));

            if (["completed", "stopped", "error"].includes(p.status)) {
              clearInterval(pollInterval);
              setRunningAllPillars(false);
              await fetchGridData();
              if (onDataChanged) onDataChanged();
            }
          }
        } catch (err) {
          console.error("Lỗi polling batch:", err);
        }
      }, 500);
    } catch (e) {
      setBatchProgress((prev) => ({ ...prev, status: "error", message: String(e) }));
      setRunningAllPillars(false);
    }
  };

  const handleStopBatch = async () => {
    try {
      await fetch("/api/pipeline/stop", { method: "POST" });
    } catch (e) {
      console.error("Lỗi dừng batch:", e);
    }
  };

  const handleOpenExistingAudit = async (it) => {
    const itemId = it.id || items.indexOf(it) + 1;
    const kw = it.search_keyword || itemKeywords[itemId] || extractDefaultKeyword(it);

    setAuditModal({
      isOpen: true,
      item: it,
      keyword: kw,
      erpKeyword: it.ma_vt || kw,
      status: "completed",
      activeStep: 6,
      auditData: {
        item_id: itemId,
        keyword_used: kw,
        result: {
          don_gia_trinh: it.don_gia_trinh,
          don_gia_thong_nhat: it.don_gia_thong_nhat,
          thanh_tien_thong_nhat: it.thanh_tien_thong_nhat,
          gia_tri_giam: it.gia_tri_giam,
        },
        synthesis: { coverage_score: 90, summary_text: it.danh_gia_ttd },
        steps: [],
      },
      isFromCache: true,
    });

    try {
      const resEv = await fetch(`/api/evidence/get?item_id=${itemId}&_t=${Date.now()}`);
      if (resEv.ok) {
        const dataEv = await resEv.json();
        if (dataEv.success && dataEv.evidence) {
          const ev = dataEv.evidence;
          setAuditModal((prev) => {
            if (!prev.isOpen || prev.item?.id !== it.id) return prev;
            return {
              ...prev,
              erpKeyword: ev.erp?.keyword || it.ma_vt || prev.erpKeyword,
              auditData: {
                ...prev.auditData,
                synthesis: {
                  ...prev.auditData?.synthesis,
                  coverage_score: ev.synthesis?.coverage_score || 100,
                  summary_text: ev.synthesis?.summary_text || it.danh_gia_ttd,
                },
                steps: buildCompletedAuditSteps(ev, it),
              },
            };
          });
        }
      }
    } catch (err) {
      console.warn("Lỗi nạp chi tiết chứng cứ:", err);
    }
  };

  // Drawer active entry + Prev/Next navigation
  const activeDrawerEntry = useMemo(() => {
    if (activeDrawerItemId === null) return null;
    const idx = items.findIndex((it, i) => (it.id || i + 1) === activeDrawerItemId);
    if (idx === -1) return null;
    return { item: items[idx], origIdx: idx, itemId: activeDrawerItemId };
  }, [items, activeDrawerItemId]);

  const handleNavigateDrawer = useCallback(
    (dir) => {
      if (visibleItems.length === 0 || activeDrawerItemId === null) return;
      const curPos = visibleItems.findIndex((e) => e.itemId === activeDrawerItemId);
      if (curPos === -1) return;
      const nextPos = (curPos + dir + visibleItems.length) % visibleItems.length;
      setActiveDrawerItemId(visibleItems[nextPos].itemId);
    },
    [visibleItems, activeDrawerItemId],
  );

  // KPI summary values
  const giamTru =
    stats.total_giam_tru !== undefined
      ? stats.total_giam_tru
      : Math.max(0, stats.total_trinh - stats.total_thong_nhat);
  const pctGiam = stats.total_trinh > 0 ? (giamTru / stats.total_trinh) * 100 : 0;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-50 h-full">
      {/* 1. ULTRA-COMPACT HORIZONTAL KPI SUMMARY BAR (~54px) */}
      <section className="bg-white border-b border-slate-200 px-4 py-2 shrink-0 z-20 select-none">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-y-2 divide-x-0 lg:divide-x divide-slate-200 items-center">
          {/* KPI 1: Tổng số mục */}
          <div className="lg:pr-4 flex flex-col justify-center">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Tổng số mục
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-base font-bold text-slate-900 tabular-nums">
                {stats.total_items} mục
              </span>
              <span className="text-[11px] text-slate-400">Hồ sơ dự toán</span>
            </div>
          </div>

          {/* KPI 2: Tiến độ lưu CSDL thẩm định */}
          <div className="lg:px-4 flex flex-col justify-center">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                Tiến độ thẩm định
              </span>
              <span className="text-[11px] font-semibold text-[#0F6CBD] tabular-nums">
                {savedPct.toFixed(0)}%
              </span>
            </div>
            <div className="flex items-center gap-2.5 mt-1">
              <span className="text-sm font-bold text-slate-900 tabular-nums shrink-0">
                {counts.saved} / {counts.all} mục
              </span>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F6CBD] rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, savedPct)}%` }}
                />
              </div>
            </div>
          </div>

          {/* KPI 3: Tổng giá trình duyệt */}
          <div className="lg:px-4 flex flex-col justify-center">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Tổng giá đề nghị
            </span>
            <div className="mt-0.5">
              <span className="text-base font-bold text-slate-800 tabular-nums">
                {fmtVnd(stats.total_trinh)}
              </span>
            </div>
          </div>

          {/* KPI 4: Tổng giá thẩm định */}
          <div className="lg:px-4 flex flex-col justify-center">
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
              Tổng giá thống nhất
            </span>
            <div className="mt-0.5">
              <span className="text-base font-bold text-[#0F6CBD] tabular-nums">
                {stats.total_thong_nhat > 0 ? fmtVnd(stats.total_thong_nhat) : "—"}
              </span>
            </div>
          </div>

          {/* KPI 5: Giảm trừ / Tiết kiệm (click lọc nhanh mục giảm) */}
          <div
            onClick={() => setFilterTab((prev) => (prev === "savings" ? "all" : "savings"))}
            title="Bấm để lọc nhanh các mục có giá trị giảm trừ / tiết kiệm"
            className={`col-span-2 sm:col-span-1 lg:pl-4 flex flex-col justify-center cursor-pointer rounded-md transition ${
              filterTab === "savings" ? "bg-emerald-50/70 -my-1 py-1 pr-2" : "hover:bg-slate-50"
            }`}
          >
            <span className="text-[11px] font-medium text-slate-500 uppercase tracking-wider flex items-center justify-between">
              <span>Giảm trừ / Tiết kiệm</span>
              {filterTab === "savings" && (
                <span className="text-[10px] font-semibold text-emerald-700 normal-case">
                  Đang lọc
                </span>
              )}
            </span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-base font-bold text-emerald-600 tabular-nums">
                {giamTru > 0 ? `-${fmtVnd(giamTru)}` : "0 ₫"}
              </span>
              {giamTru > 0 && (
                <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 tabular-nums">
                  -{pctGiam.toFixed(2)}%
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. UNIFIED, CONSISTENT FILTER & ACTION TOOLBAR (Height: 44px, all controls h-8) */}
      <section className="h-11 bg-slate-50/90 border-b border-slate-200 px-4 flex items-center justify-between gap-3 shrink-0 z-20 overflow-x-auto select-none">
        {/* Trái: Search + Segmented Status Filter Tabs */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative w-56 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã ERP, tên vật tư, quy cách..."
              className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0F6CBD] focus:ring-1 focus:ring-[#0F6CBD]/40 transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Segmented Filter Tabs (h-8 đồng nhất) */}
          <div className="h-8 p-0.5 bg-slate-200/70 rounded-md flex items-center gap-0.5 border border-slate-200/80">
            <button
              type="button"
              onClick={() => {
                setFilterTab("all");
                setOnlyOver12M(false);
              }}
              className={`h-7 px-2.5 rounded text-xs font-medium transition cursor-pointer ${
                filterTab === "all"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Tất cả <span className="ml-0.5 text-[11px] text-slate-400 tabular-nums">({counts.all})</span>
            </button>

            <button
              type="button"
              onClick={() => setFilterTab("savings")}
              className={`h-7 px-2.5 rounded text-xs font-medium transition flex items-center gap-1.5 cursor-pointer ${
                filterTab === "savings"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span>Giảm giá</span>
              <span className="text-[11px] text-slate-400 tabular-nums">({counts.savings})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterTab("saved");
                setOnlyOver12M(false);
              }}
              className={`h-7 px-2.5 rounded text-xs font-medium transition flex items-center gap-1.5 cursor-pointer ${
                filterTab === "saved"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#0F6CBD]" />
              <span>Đã lưu</span>
              <span className="text-[11px] text-slate-400 tabular-nums">({counts.saved})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterTab("unsaved");
                setOnlyOver12M(false);
              }}
              className={`h-7 px-2.5 rounded text-xs font-medium transition flex items-center gap-1.5 cursor-pointer ${
                filterTab === "unsaved"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              <span>Chưa lưu</span>
              <span className="text-[11px] text-slate-400 tabular-nums">({counts.unsaved})</span>
            </button>
          </div>

          {filterTab === "savings" && (
            <button
              type="button"
              onClick={() => setOnlyOver12M((v) => !v)}
              className={`h-8 px-2.5 rounded-md text-xs font-medium border transition flex items-center gap-1.5 cursor-pointer ${
                onlyOver12M
                  ? "bg-amber-50 border-amber-300 text-amber-800"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
              title="Lọc các căn cứ thời gian mua sắm đã quá 12 tháng"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-600" />
              <span>&gt; 12 tháng</span>
            </button>
          )}
        </div>

        {/* Phải: Gom nhóm + Sắp xếp + 1 nút Primary Action duy nhất (#0F6CBD) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setGroupByPycvt((v) => !v)}
            className={`h-8 px-2.5 rounded-md text-xs font-medium border transition flex items-center gap-1.5 cursor-pointer ${
              groupByPycvt
                ? "bg-[#EFF6FC] border-[#0F6CBD]/40 text-[#0F548C]"
                : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
            }`}
            title="Gom nhóm danh sách theo số Phiếu yêu cầu vật tư (PYCVT)"
          >
            <FolderKanban className="w-3.5 h-3.5" />
            <span>Gom PYCVT</span>
          </button>

          <div className="relative">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-8 pl-2.5 pr-7 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-md text-xs font-medium focus:outline-none focus:border-[#0F6CBD] appearance-none cursor-pointer"
            >
              <option value="stt">Sắp xếp: STT gốc</option>
              <option value="diffDesc">Giảm trừ nhiều nhất</option>
              <option value="totalDesc">Giá trị lớn nhất</option>
              <option value="dgTrinhDesc">ĐG trình: Cao → Thấp</option>
              <option value="dgTrinhAsc">ĐG trình: Thấp → Cao</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <button
            type="button"
            onClick={handleRunAll5Pillars}
            disabled={runningAllPillars}
            className="h-8 px-3 rounded-md text-xs font-medium bg-[#0F6CBD] hover:bg-[#115EA3] active:bg-[#0F548C] disabled:opacity-50 text-white shadow-xs transition flex items-center gap-1.5 cursor-pointer"
            title="Chạy tự động đối soát 5 cơ sở cho toàn bộ danh mục"
          >
            {runningAllPillars ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Đang đối soát...</span>
              </>
            ) : (
              <>
                <Zap className="w-3.5 h-3.5" />
                <span>Chạy đối chiếu 5 cơ sở</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Realtime Batch Progress Banner (chỉ hiện khi đang chạy batch) */}
      {batchProgress.isOpen && (
        <div className="bg-slate-900 text-white px-4 py-2.5 border-b border-slate-800 shrink-0">
          <div className="flex items-center justify-between gap-3 mb-1.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {batchProgress.status === "running" ? (
                <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
              ) : batchProgress.status === "completed" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span className="text-xs font-semibold truncate">
                {batchProgress.status === "running" && batchProgress.current_item
                  ? `Đang đối soát (${batchProgress.current}/${batchProgress.total}): ${batchProgress.current_item}`
                  : batchProgress.message}
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-blue-300 shrink-0 tabular-nums">
                {batchProgress.percent}%
              </span>
              {batchProgress.elapsed_seconds > 0 && (
                <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                  {batchProgress.elapsed_seconds}s
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {batchProgress.total_savings > 0 && (
                <span className="text-xs font-semibold text-emerald-400 tabular-nums hidden md:inline">
                  Tiết kiệm: {fmtVnd(batchProgress.total_savings)}
                </span>
              )}
              {batchProgress.status === "running" ? (
                <button
                  type="button"
                  onClick={handleStopBatch}
                  className="h-6 px-2.5 rounded text-[11px] font-medium bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                >
                  Dừng
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setBatchProgress((prev) => ({ ...prev, isOpen: false }))}
                  className="h-6 px-2.5 rounded text-[11px] font-medium bg-slate-700 hover:bg-slate-600 text-slate-200 cursor-pointer"
                >
                  Đóng
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#0F6CBD] rounded-full transition-all duration-300"
              style={{ width: `${batchProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* 3. MAIN WORKSPACE: HIGH-DENSITY DATA TABLE + SLIDE-OUT DETAIL DRAWER */}
      <div className="flex-1 flex overflow-hidden relative bg-white min-h-0">
        {/* Bảng dữ liệu mật độ cao (cuộn độc lập) */}
        <div className="flex-1 overflow-auto relative">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20 bg-slate-100/95 backdrop-blur-xs text-slate-600 font-semibold border-b border-slate-200 select-none">
              <tr className="h-9">
                <th className="sticky left-0 z-30 bg-slate-100 w-11 px-2 text-center border-r border-slate-200/70">
                  STT
                </th>
                <th className="sticky left-11 z-30 bg-slate-100 w-28 px-2.5 border-r border-slate-200 sticky-left-shadow">
                  Mã ERP
                </th>
                <th className="min-w-[260px] max-w-[360px] px-3 border-r border-slate-200/70">
                  Tên vật tư &amp; Quy cách kỹ thuật
                </th>
                <th className="w-14 px-2 text-center border-r border-slate-200/70">ĐVT</th>
                <th className="w-14 px-2 text-right border-r border-slate-200/70">SL</th>
                <th className="w-32 px-3 text-right border-r border-slate-200/70">Đơn giá ĐN</th>
                <th className="w-32 px-3 text-right border-r border-slate-200/70 bg-[#EFF6FC]/60 text-[#0F548C]">
                  Đơn giá TĐ
                </th>
                <th className="w-36 px-3 text-right border-r border-slate-200/70">Thành tiền TĐ</th>
                <th className="w-24 px-2.5 text-right border-r border-slate-200/70">Chênh lệch</th>
                <th className="w-56 px-3 border-r border-slate-200/70">
                  Trạng thái &amp; 5 nguồn đối chiếu
                </th>
                <th className="sticky right-0 z-30 bg-slate-100 w-24 px-2 text-center border-l border-slate-200 sticky-right-shadow">
                  Thao tác
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 text-slate-700">
              {visibleItems.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-16 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <Search className="w-6 h-6 text-slate-300 mb-2" />
                      <p className="text-sm font-medium text-slate-700">
                        Không tìm thấy vật tư phù hợp
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái phía trên.
                      </p>
                      {(searchQuery || filterTab !== "all") && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setFilterTab("all");
                            setOnlyOver12M(false);
                          }}
                          className="mt-3 h-7 px-3 rounded-md text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Xóa bộ lọc
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                Object.entries(groupedVisibleItems).map(([groupKey, entries]) => {
                  const isCollapsed = collapsedGroups.has(groupKey);
                  return (
                    <React.Fragment key={groupKey}>
                      {groupByPycvt && (
                        <tr
                          onClick={() => toggleGroupCollapse(groupKey)}
                          className="bg-slate-100/90 hover:bg-slate-200/60 cursor-pointer border-y border-slate-200"
                        >
                          <td colSpan={11} className="px-3 py-1.5 text-xs font-semibold text-slate-800">
                            <span className="mr-1.5 text-slate-500">{isCollapsed ? "▸" : "▾"}</span>
                            PYCVT: <span className="font-mono text-[#0F548C]">{groupKey}</span>
                            <span className="ml-2 text-[11px] font-normal text-slate-500 tabular-nums">
                              ({entries.length} mục)
                            </span>
                          </td>
                        </tr>
                      )}

                      {!isCollapsed &&
                        entries.map(({ it, origIdx, itemId }) => {
                          const sl = parseFloat(it.so_luong) || 1;
                          const dgTrinh = parseFloat(it.don_gia_trinh) || 0;
                          const dgTN = parseFloat(it.don_gia_thong_nhat) || 0;
                          const hasTN = dgTN > 0;
                          const effectiveUnit = hasTN ? dgTN : dgTrinh;
                          const effectiveTotal = hasTN
                            ? parseFloat(it.thanh_tien_thong_nhat) || sl * dgTN
                            : parseFloat(it.thanh_tien_trinh) || sl * dgTrinh;

                          const diffUnit = hasTN ? dgTN - dgTrinh : 0;
                          const diffPct =
                            hasTN && dgTrinh > 0 ? ((diffUnit / dgTrinh) * 100).toFixed(1) : "0.0";

                          const saved = isItemSaved(it, origIdx);
                          const evStat = evidenceStatus[String(itemId)] || {};
                          const isActiveRow = activeDrawerItemId === itemId;
                          const isRunningThis = runningItemIds.has(itemId);
                          const timeDelta =
                            hasTN && diffUnit < 0 ? extractEvidenceDateDelta(it) : null;

                          const rowBg = isActiveRow
                            ? "bg-[#EFF6FC]/80"
                            : "bg-white hover:bg-slate-50/90";
                          const stickyBg = isActiveRow
                            ? "bg-[#E8F2FC]"
                            : "bg-white group-hover:bg-slate-50";

                          return (
                            <tr
                              key={itemId}
                              onClick={() => setActiveDrawerItemId(itemId)}
                              className={`group h-12 transition-colors cursor-pointer ${rowBg}`}
                            >
                              {/* STT */}
                              <td
                                className={`sticky left-0 z-10 ${stickyBg} px-2 text-center font-medium text-slate-400 tabular-nums border-r border-slate-100`}
                              >
                                {it.stt || origIdx + 1}
                              </td>

                              {/* Mã ERP + PYCVT phụ */}
                              <td
                                className={`sticky left-11 z-10 ${stickyBg} px-2.5 border-r border-slate-200/80 sticky-left-shadow`}
                              >
                                <div
                                  className="font-mono text-[11px] font-medium text-slate-700 truncate max-w-[104px]"
                                  title={it.ma_vt || "Chưa có mã ERP"}
                                >
                                  {it.ma_vt || "—"}
                                </div>
                                {it.pycvt && (
                                  <div
                                    className="font-mono text-[10px] text-slate-400 truncate max-w-[104px]"
                                    title={`PYCVT: ${it.pycvt}`}
                                  >
                                    {it.pycvt}
                                  </div>
                                )}
                              </td>

                              {/* Tên vật tư & Quy cách KT (2 dòng gọn) */}
                              <td
                                className="px-3 py-1.5 border-r border-slate-100 max-w-[360px]"
                                title={`${it.ten_vt || ""}${it.thong_so_kt ? ` — ${it.thong_so_kt}` : ""}`}
                              >
                                <div className="font-medium text-slate-900 truncate leading-tight">
                                  {it.ten_vt || "—"}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate mt-0.5 leading-tight">
                                  {it.thong_so_kt || it.hang_sx || it.part_no || "Chưa có quy cách chi tiết"}
                                </div>
                              </td>

                              {/* ĐVT */}
                              <td className="px-2 text-center text-slate-600 border-r border-slate-100">
                                {it.dvt || "—"}
                              </td>

                              {/* SL */}
                              <td className="px-2 text-right font-medium text-slate-800 tabular-nums border-r border-slate-100">
                                {sl}
                              </td>

                              {/* ĐG Trình */}
                              <td className="px-3 text-right text-slate-600 tabular-nums border-r border-slate-100">
                                {fmt(dgTrinh)}
                              </td>

                              {/* ĐG Thẩm định */}
                              <td className="px-3 text-right border-r border-slate-100 bg-[#EFF6FC]/25">
                                {hasTN ? (
                                  <span className="font-semibold text-slate-900 tabular-nums">
                                    {fmt(dgTN)}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400 italic">Chưa TĐ</span>
                                )}
                              </td>

                              {/* Thành tiền TĐ */}
                              <td className="px-3 text-right font-semibold text-slate-800 tabular-nums border-r border-slate-100">
                                {fmt(effectiveTotal)}
                              </td>

                              {/* Chênh lệch (%) */}
                              <td className="px-2.5 text-right border-r border-slate-100 tabular-nums">
                                {!hasTN ? (
                                  <span className="text-slate-300">—</span>
                                ) : diffUnit < 0 ? (
                                  <span className="font-semibold text-emerald-600">{diffPct}%</span>
                                ) : diffUnit > 0 ? (
                                  <span className="font-semibold text-rose-600">+{diffPct}%</span>
                                ) : (
                                  <span className="text-slate-400">0.0%</span>
                                )}
                              </td>

                              {/* Trạng thái & 5 nguồn đối chiếu (2 tầng micro gọn sạch) */}
                              <td className="px-3 py-1 border-r border-slate-100">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5">
                                    {saved ? (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10.5px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                        Đã lưu
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                                        Chưa lưu
                                      </span>
                                    )}
                                    {timeDelta?.isOver12Months && (
                                      <span
                                        className="px-1.5 py-0.2 rounded-full text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200"
                                        title={`Căn cứ thời gian: ${timeDelta.label}`}
                                      >
                                        &gt;12T
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1">
                                    {EVIDENCE_PILLARS.map((p) => {
                                      const active = Boolean(evStat[p.key]);
                                      return (
                                        <span
                                          key={p.key}
                                          title={`${p.title}: ${active ? "Đã có chứng cứ" : "Chưa có dữ liệu"}`}
                                          className={`px-1.5 py-0 rounded text-[9.5px] font-semibold border ${
                                            active
                                              ? "bg-[#EFF6FC] text-[#0F548C] border-[#0F6CBD]/30"
                                              : "bg-slate-50 text-slate-300 border-slate-200/60"
                                          }`}
                                        >
                                          {p.label}
                                        </span>
                                      );
                                    })}
                                  </div>
                                </div>
                              </td>

                              {/* Thao tác gọn 1 hàng (Sticky Right) */}
                              <td
                                onClick={(e) => e.stopPropagation()}
                                className={`sticky right-0 z-10 ${stickyBg} px-2 text-center border-l border-slate-200/80 sticky-right-shadow`}
                              >
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setActiveDrawerItemId((prev) =>
                                        prev === itemId ? null : itemId,
                                      )
                                    }
                                    className={`h-7 px-2 rounded text-[11px] font-medium transition cursor-pointer ${
                                      isActiveRow
                                        ? "bg-[#0F6CBD] text-white"
                                        : "text-slate-600 hover:text-[#0F6CBD] hover:bg-[#EFF6FC] border border-transparent hover:border-[#0F6CBD]/30"
                                    }`}
                                  >
                                    Chi tiết
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleRun5Pillars(itemId, true)}
                                    disabled={isRunningThis}
                                    title="Tra nhanh 5 cơ sở cho mục này"
                                    className="w-7 h-7 rounded flex items-center justify-center text-slate-500 hover:text-[#0F6CBD] hover:bg-[#EFF6FC] transition disabled:opacity-50 cursor-pointer"
                                  >
                                    {isRunningThis ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F6CBD]" />
                                    ) : (
                                      <Zap className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Interactive Slide-Out Detail Drawer (460px bên phải) */}
        {activeDrawerEntry && (
          <ItemDetailDrawer
            item={activeDrawerEntry.item}
            origIdx={activeDrawerEntry.origIdx}
            isSaved={isItemSaved(activeDrawerEntry.item, activeDrawerEntry.origIdx)}
            keyword={itemKeywords[activeDrawerEntry.itemId] || ""}
            isRunning={runningItemIds.has(activeDrawerEntry.itemId)}
            onClose={() => setActiveDrawerItemId(null)}
            onNavigate={handleNavigateDrawer}
            onKeywordChange={handleKeywordChange}
            onApplyPrice={handleApplyPrice}
            onKeepTrinhPrice={handleKeepTrinhPrice}
            onRun5Pillars={handleRun5Pillars}
            onOpenAuditModal={handleOpenExistingAudit}
            onOpenInspector={onSelectInspectorItem}
            onExportPdf={handleExportPdf}
          />
        )}
      </div>

      {/* Modal Minh Bạch Hóa Tiến Trình & Báo Cáo 5 Cơ Sở */}
      <AuditProgressModal
        isOpen={auditModal.isOpen}
        onClose={() => setAuditModal((prev) => ({ ...prev, isOpen: false }))}
        item={auditModal.item}
        keyword={auditModal.keyword}
        erpKeyword={auditModal.erpKeyword}
        status={auditModal.status}
        activeStep={auditModal.activeStep}
        auditData={auditModal.auditData}
        onExportPdf={handleExportPdf}
        onOpenInspector={onSelectInspectorItem}
        isFromCache={Boolean(auditModal.isFromCache || auditModal.auditData?.is_from_cache)}
        onForceRescan={(reItemId) => {
          const targetId = reItemId || auditModal.item?.id;
          if (targetId) handleRun5Pillars(targetId, true, true);
        }}
        onItemUpdated={(updatedItem) => {
          if (!updatedItem) return;
          const targetId = updatedItem.id;
          const nextItems = items.map((it, idx) =>
            it.id === targetId || idx + 1 === targetId ? { ...it, ...updatedItem } : it,
          );
          persistUpdatedItems(nextItems);
          setAuditModal((prev) => {
            const isMatch =
              prev.item?.id === targetId || prev.auditData?.item_id === targetId;
            if (!isMatch) return prev;
            return {
              ...prev,
              item: { ...prev.item, ...updatedItem },
              auditData: {
                ...prev.auditData,
                don_gia_thong_nhat: updatedItem.don_gia_thong_nhat,
                co_so_thong_nhat: updatedItem.co_so_thong_nhat,
                result: { ...(prev.auditData?.result || {}), ...updatedItem },
              },
            };
          });
        }}
      />
    </div>
  );
}
