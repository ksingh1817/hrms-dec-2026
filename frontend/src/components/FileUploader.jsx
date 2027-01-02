import React, { useRef, useState } from 'react';
import { ExternalLink, FileText, Trash2, UploadCloud } from 'lucide-react';
import { getAccessToken, getApiBase } from '../lib/api.js';
import { Button } from './ui.jsx';

export function FileUploader({
  category = 'ATTACHMENT',
  entityType = 'General',
  entityId = null,
  accept = 'image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.csv,.txt',
  label = 'Upload File',
  value = null,
  onUploaded,
  onRemoved,
}) {
  const inputRef = useRef(null);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const handleFile = (file) => {
    if (!file) return;
    setError('');
    if (file.size > 10 * 1024 * 1024) {
      setError('File exceeds 10 MB limit.');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('category', category);
    formData.append('entityType', entityType);
    if (entityId) formData.append('entityId', entityId);

    setUploading(true);
    setProgress(5);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${getApiBase()}/files/upload`);
    const token = getAccessToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        setProgress(Math.min(95, Math.round((e.loaded / e.total) * 100)));
      }
    };

    xhr.onload = () => {
      setUploading(false);
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && json?.data) {
        setProgress(100);
        onUploaded?.(json.data);
      } else {
        setProgress(0);
        setError(json?.message || `Upload failed (${xhr.status})`);
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      setProgress(0);
      setError('Network error while uploading file. Please retry.');
    };

    xhr.send(formData);
  };

  return (
    <div className="space-y-2">
      {value ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            {value.mimeType?.startsWith('image/') ? (
              <img src={value.secureUrl} alt={value.originalName} className="h-9 w-9 rounded object-cover border border-emerald-200 shrink-0" />
            ) : (
              <FileText className="h-5 w-5 text-emerald-700 shrink-0" />
            )}
            <div className="min-w-0">
              <p className="font-medium text-slate-900 truncate">{value.originalName}</p>
              <a
                href={value.secureUrl}
                target="_blank"
                rel="noreferrer"
                className="text-teal-700 hover:underline inline-flex items-center gap-1"
              >
                Preview <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
          {onRemoved && (
            <button type="button" onClick={onRemoved} className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer" aria-label="Remove uploaded file">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center space-y-2">
          <input
            ref={inputRef}
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <UploadCloud className="h-5 w-5 text-slate-400 mx-auto" />
          <p className="text-xs text-slate-600">{label} (max 10 MB, 5 MB images)</p>
          <Button type="button" size="xs" variant="secondary" loading={uploading} onClick={() => inputRef.current?.click()}>
            Choose File
          </Button>
          {uploading && (
            <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden max-w-xs mx-auto">
              <div className="h-full bg-teal-600 transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
}
