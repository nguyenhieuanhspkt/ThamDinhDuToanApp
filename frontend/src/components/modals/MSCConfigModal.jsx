import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Globe,
  Key,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  HelpCircle,
  Server,
  ShieldCheck,
  ExternalLink,
  Clock,
  Terminal,
  User,
  Square,
} from 'lucide-react';
import { useToast } from '../ui/Toast.jsx';

const MAX_AGE_OPTIONS = [
  { value: 0, label: 'Theo hạn JWT của e-GP (~24 giờ)' },
  { value: 4, label: 'Yêu cầu đăng nhập lại sau 4 giờ' },
  { value: 8, label: 'Yêu cầu đăng nhập lại sau 8 giờ' },
  { value: 12, label: 'Yêu cầu đăng nhập lại sau 12 giờ' },
];

export default function MSCConfigModal({ isOpen, onClose, onStatusUpdated }) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('webview'); // 'webview' | 'bearer' | 'curl'
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);

  const [bearerToken, setBearerToken] = useState('');
  const [curlCommand, setCurlCommand] = useState('');
  const [maxAgeHours, setMaxAgeHours] = useState(0);

  const [statusInfo, setStatusInfo] = useState({
    active: false,
    message: 'Chưa kiểm tra kết nối',
    username: '',
    full_name: '',
    expires_at: 'N/A',
    remaining_str: '',
    max_age_hours: 0,
  });

  const [webviewState, setWebviewState] = useState({
    status: 'IDLE',
    message: '',
  });
  const pollTimerRef = useRef(null);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const fetchStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/msc/status');
      const data = await res.json();
      setStatusInfo(data);
      if (typeof data.max_age_hours === 'number') {
        setMaxAgeHours(data.max_age_hours);
      }
    } catch (e) {
      console.error('Failed to fetch MSC status:', e);
      toast.error('Không thể kiểm tra kết nối Mua Sắm Công');
    } finally {
      setLoading(false);
    }
  };

  const pollWebviewStatus = async () => {
    try {
      const res = await fetch('/api/msc/webview-login/status');
      const data = await res.json();
      setWebviewState(data);

      if (data.status === 'SUCCESS') {
        stopPolling();
        toast.success(data.message || 'Đăng nhập Mua Sắm Công & cập nhật Bearer thành công!');
        await fetchStatus();
        if (onStatusUpdated) onStatusUpdated();
      } else if (data.status === 'ERROR' || data.status === 'CANCELLED') {
        stopPolling();
        if (data.status === 'ERROR') {
          toast.error(data.message || 'Đăng nhập WebView thất bại');
        }
      }
    } catch (e) {
      console.error('Poll webview error:', e);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchStatus();
      pollWebviewStatus();
    } else {
      stopPolling();
    }
    return () => stopPolling();
  }, [isOpen]);

  const handleStartWebviewLogin = async () => {
    try {
      setWebviewState({
        status: 'LAUNCHING',
        message: 'Đang mở cửa sổ trình duyệt Mua Sắm Công...',
      });
      const res = await fetch('/api/msc/webview-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_age_hours: Number(maxAgeHours) || 0 }),
      });
      const data = await res.json();
      setWebviewState(data);

      stopPolling();
      pollTimerRef.current = setInterval(pollWebviewStatus, 1200);
    } catch (e) {
      setWebviewState({ status: 'ERROR', message: 'Không thể khởi động cửa sổ WebView.' });
      toast.error('Lỗi khi khởi động cửa sổ đăng nhập Mua Sắm Công');
    }
  };

  const handleCancelWebviewLogin = async () => {
    stopPolling();
    try {
      const res = await fetch('/api/msc/webview-login/cancel', { method: 'POST' });
      const data = await res.json();
      setWebviewState(data);
    } catch (e) {
      setWebviewState({ status: 'CANCELLED', message: 'Đã hủy đăng nhập WebView.' });
    }
  };

  const handleMaxAgeChange = async (newHours) => {
    const num = Number(newHours) || 0;
    setMaxAgeHours(num);
    try {
      const res = await fetch('/api/msc/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_age_hours: num }),
      });
      const data = await res.json();
      if (data.success) {
        setStatusInfo(data);
        if (onStatusUpdated) onStatusUpdated();
      }
    } catch (e) {
      console.error('Failed to update max_age_hours:', e);
    }
  };

  const handleUpdateBearer = async (e) => {
    if (e) e.preventDefault();
    if (!bearerToken.trim()) {
      toast.error('Vui lòng dán chuỗi Bearer Token (eyJ...)');
      return;
    }

    setUpdating(true);
    try {
      const res = await fetch('/api/msc/update-bearer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bearer_token: bearerToken.trim(),
          max_age_hours: Number(maxAgeHours) || 0,
        }),
      });
      const data = await res.json();
      if (data.success || data.active) {
        toast.success(data.message || 'Đã cập nhật Bearer Token Mua Sắm Công thành công!');
        setBearerToken('');
        await fetchStatus();
        if (onStatusUpdated) onStatusUpdated();
      } else {
        toast.error(data.message || 'Cập nhật Bearer Token thất bại');
      }
    } catch (e) {
      toast.error('Lỗi khi gửi Bearer Token đến máy chủ');
    } finally {
      setUpdating(false);
    }
  };

  const handleUpdateCurl = async (e) => {
    if (e) e.preventDefault();
    if (!curlCommand.trim()) {
      toast.error('Vui lòng dán chuỗi cURL từ Chrome/Edge DevTools');
      return;
    }

    setUpdating(true);
    try {
      const res = await fetch('/api/msc/update-curl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          curl_command: curlCommand,
          max_age_hours: Number(maxAgeHours) || 0,
        }),
      });
      const data = await res.json();

      if (data.success || data.active) {
        toast.success(data.message || 'Đã kích hoạt phiên Mua Sắm Công thành công!');
        setCurlCommand('');
        await fetchStatus();
        if (onStatusUpdated) onStatusUpdated();
      } else {
        toast.error(data.message || 'Cập nhật cURL thất bại');
      }
    } catch (e) {
      toast.error('Lỗi khi gửi cURL đến máy chủ');
    } finally {
      setUpdating(false);
    }
  };

  if (!isOpen) return null;

  const isWebviewRunning = ['LAUNCHING', 'WAITING_LOGIN', 'VERIFYING'].includes(webviewState.status);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header Modal */}
        <div className="bg-slate-950 px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-orange-500/10 border border-orange-500/20 text-orange-400">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white uppercase tracking-wider">
                Xác Thực Tài Khoản e-GP Mua Sắm Công
              </h3>
              <p className="text-[11px] text-slate-400 font-medium">
                Mạng Đấu thầu Quốc gia (muasamcong.mof.gov.vn) — Xác thực Bearer JWT
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 overflow-y-auto custom-scrollbar">
          {/* Card Trạng Thái Kết Nối */}
          <div
            className={`p-4 rounded-xl border flex items-start justify-between gap-3 ${
              statusInfo.active
                ? 'bg-emerald-950/40 border-emerald-800/80 text-emerald-300'
                : 'bg-amber-950/40 border-amber-800/80 text-amber-300'
            }`}
          >
            <div className="flex items-start gap-3">
              {statusInfo.active ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider flex items-center gap-2 flex-wrap">
                  <span>Trạng Thái:</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-black ${
                      statusInfo.active
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {statusInfo.active ? 'ĐÃ ĐĂNG NHẬP (200 OK)' : 'CẦN ĐĂNG NHẬP / HẾT HẠN'}
                  </span>
                </div>
                <div className="text-[11px] opacity-90 font-medium">{statusInfo.message}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] opacity-85 font-mono pt-1">
                  {statusInfo.username && (
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3 h-3 text-orange-300" />
                      Tài khoản: <strong className="text-white">{statusInfo.username}</strong>
                      {statusInfo.full_name ? ` (${statusInfo.full_name})` : ''}
                    </span>
                  )}
                  {statusInfo.expires_at && statusInfo.expires_at !== 'N/A' && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-orange-300" />
                      Hạn Bearer: <strong className="text-orange-200">{statusInfo.expires_at}</strong>
                      {statusInfo.remaining_str ? ` (${statusInfo.remaining_str})` : ''}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              onClick={fetchStatus}
              disabled={loading}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition border border-slate-700 disabled:opacity-50 shrink-0"
              title="Kiểm tra lại trạng thái Bearer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Cài đặt thời hạn tự động nhắc đăng nhập lại */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-300 font-semibold">
              <Clock className="w-4 h-4 text-orange-400 shrink-0" />
              <span>Chu kỳ yêu cầu đăng nhập lại:</span>
            </div>
            <select
              value={maxAgeHours}
              onChange={(e) => handleMaxAgeChange(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-orange-500"
            >
              {MAX_AGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Tabs Chuyển Phương Thức Xác Thực */}
          <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('webview')}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                activeTab === 'webview'
                  ? 'bg-orange-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" /> Đăng nhập WebView
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('bearer')}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                activeTab === 'bearer'
                  ? 'bg-orange-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Key className="w-3.5 h-3.5" /> Nhập Bearer Token
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('curl')}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                activeTab === 'curl'
                  ? 'bg-orange-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" /> Dán cURL (Cũ)
            </button>
          </div>

          {/* TAB 1: ĐĂNG NHẬP WEBVIEW (ID + PASS + RECAPTCHA + OTP) */}
          {activeTab === 'webview' && (
            <div className="space-y-4">
              <div className="bg-slate-950/70 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="text-xs text-slate-300 leading-relaxed">
                  Mở cửa sổ trình duyệt chính chủ <strong className="text-orange-300">muasamcong.mof.gov.vn</strong> để bạn tự nhập
                  <strong> ID, Mật khẩu, xác minh reCAPTCHA và mã OTP Google Authenticator</strong>.
                  Ngay khi đăng nhập xong, ứng dụng sẽ <strong>tự động thu nhận Bearer Token</strong> và đóng cửa sổ.
                </div>

                {isWebviewRunning ? (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-xl bg-orange-950/40 border border-orange-500/40 text-orange-200 text-xs flex items-start gap-2.5">
                      <RefreshCw className="w-4 h-4 animate-spin text-orange-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold uppercase text-[11px] text-orange-300">
                          {webviewState.status === 'LAUNCHING' && 'Đang mở cửa sổ trình duyệt...'}
                          {webviewState.status === 'WAITING_LOGIN' && 'Đang chờ bạn hoàn tất đăng nhập & nhập OTP...'}
                          {webviewState.status === 'VERIFYING' && 'Đã bắt được Bearer! Đang xác thực...'}
                        </div>
                        <p className="mt-1 text-[11px] opacity-90">{webviewState.message}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleCancelWebviewLogin}
                      className="w-full py-2.5 bg-slate-800 hover:bg-red-900/70 text-slate-200 hover:text-red-100 border border-slate-700 hover:border-red-700 rounded-xl font-bold text-xs transition flex items-center justify-center gap-2"
                    >
                      <Square className="w-3.5 h-3.5" /> Hủy & Đóng Cửa Sổ Đăng Nhập
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartWebviewLogin}
                    className="w-full py-3 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold text-xs shadow-lg transition flex items-center justify-center gap-2"
                  >
                    <ExternalLink className="w-4 h-4" /> Mở Cửa Sổ Đăng Nhập Mua Sắm Công (ID + Pass + OTP)
                  </button>
                )}

                {webviewState.status === 'ERROR' && webviewState.message && (
                  <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/70 text-red-300 text-[11px]">
                    {webviewState.message}
                  </div>
                )}
              </div>

              <div className="bg-slate-950/50 p-3.5 rounded-xl border border-slate-800/80 text-[11px] text-slate-400 space-y-1.5">
                <h4 className="font-bold text-slate-300 flex items-center gap-1.5 text-xs">
                  <HelpCircle className="w-4 h-4 text-orange-400" /> Quy trình 3 bước:
                </h4>
                <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                  <li>Nhấn nút cam phía trên để mở cửa sổ <strong>muasamcong.mof.gov.vn/epricefe/</strong>.</li>
                  <li>Bấm <strong>Đăng nhập</strong> trên trang web → nhập ID, mật khẩu, tích reCAPTCHA (nếu có) và nhập mã <strong>OTP Google Authenticator</strong>.</li>
                  <li>Sau khi vào được trang tra cứu giá, ứng dụng sẽ <strong>tự động lưu Bearer Token</strong> và đóng cửa sổ giúp bạn.</li>
                </ol>
              </div>
            </div>
          )}

          {/* TAB 2: NHẬP BEARER TOKEN TRỰC TIẾP */}
          {activeTab === 'bearer' && (
            <form onSubmit={handleUpdateBearer} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Key className="w-3.5 h-3.5 text-orange-400" /> Dán Bearer Token (JWT) trực tiếp:
                </label>
                <textarea
                  rows={5}
                  value={bearerToken}
                  onChange={(e) => setBearerToken(e.target.value)}
                  placeholder="Dán chuỗi eyJhbGciOiJSUzI1NiIs... hoặc Bearer eyJhbGciOiJSUzI1NiIs..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-orange-300 placeholder:text-slate-600 focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500/50"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Hệ thống tự động kiểm tra chữ ký định dạng JWT, tài khoản sở hữu và thời hạn sử dụng (exp).
                </p>
              </div>

              <button
                type="submit"
                disabled={updating || !bearerToken.trim()}
                className="w-full py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold text-xs shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {updating ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" /> Đang kiểm tra & lưu Bearer...
                  </>
                ) : (
                  <>
                    <Server className="w-4 h-4" /> Cập Nhật Bearer Token
                  </>
                )}
              </button>
            </form>
          )}

          {/* TAB 3: DÁN CURL (DỰ PHÒNG) */}
          {activeTab === 'curl' && (
            <div className="space-y-4">
              <form onSubmit={handleUpdateCurl} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-orange-400" /> Dán Chuỗi cURL Từ Chrome / Edge DevTools:
                  </label>
                  <textarea
                    rows={5}
                    value={curlCommand}
                    onChange={(e) => setCurlCommand(e.target.value)}
                    placeholder="Ví dụ: curl --url 'https://muasamcong.mof.gov.vn/api/unau/smartsearchPrc/es/search' -H 'Authorization: Bearer eyJ...'"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-orange-300 placeholder:text-slate-600 focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500/50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={updating || !curlCommand.trim()}
                  className="w-full py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold text-xs shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {updating ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" /> Đang kiểm tra & kích hoạt...
                    </>
                  ) : (
                    <>
                      <Server className="w-4 h-4" /> Kích Hoạt Phiên Từ cURL
                    </>
                  )}
                </button>
              </form>

              <div className="bg-slate-950/70 p-3.5 rounded-xl border border-slate-800/80 text-xs space-y-1.5">
                <h4 className="font-bold text-slate-300 flex items-center gap-1.5 text-xs">
                  <HelpCircle className="w-4 h-4 text-orange-400" /> Hướng dẫn lấy cURL dự phòng:
                </h4>
                <ol className="list-decimal list-inside text-slate-400 space-y-1 text-[11px] leading-relaxed">
                  <li>Mở <strong>muasamcong.mof.gov.vn/epricefe/</strong> và đăng nhập tài khoản.</li>
                  <li>Nhấn <strong>F12</strong> → thẻ <strong>Network</strong> → tra thử 1 vật tư.</li>
                  <li>Chuột phải request <strong><code className="text-orange-300 bg-slate-900 px-1 rounded">search</code></strong> → <strong>Copy → Copy as cURL (bash)</strong> rồi dán vào trên.</li>
                </ol>
              </div>
            </div>
          )}
        </div>

        {/* Footer Modal */}
        <div className="bg-slate-950 px-6 py-3 border-t border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-bold transition"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
