import { useState, type FormEvent } from 'react';
import { Link2, Loader2, Play, Sparkles, X } from 'lucide-react';
import { extractDriveFileId } from '../../shared/drive';

interface AddLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddAndPlay: (driveId: string, customTitle?: string) => Promise<void>;
}

export function AddLinkModal({ isOpen, onClose, onAddAndPlay }: AddLinkModalProps) {
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const id = extractDriveFileId(urlInput);
    if (!id) {
      setError('Please enter a valid Google Drive share URL or file ID.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      await onAddAndPlay(id, titleInput.trim() || undefined);
      setUrlInput('');
      setTitleInput('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect Google Drive file.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="cd-modal-backdrop" onClick={onClose}>
      <div
        className="cd-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-link-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cd-modal-header">
          <div className="cd-modal-title-group">
            <span className="cd-modal-badge">
              <Sparkles size={14} />
            </span>
            <div>
              <h2 id="add-link-title">Stream Google Drive Video</h2>
              <p>Paste any public Drive link to fetch metadata and stream directly</p>
            </div>
          </div>
          <button
            type="button"
            className="cd-icon-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="cd-modal-form">
          <label className="cd-field">
            <span>Google Drive URL or File ID</span>
            <div className="cd-field-input">
              <Link2 size={16} />
              <input
                type="text"
                autoFocus
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://drive.google.com/file/d/1Rv39SjFcuMJikoyrNas4se1nOB2IN_70/view?usp=sharing"
              />
            </div>
          </label>

          <label className="cd-field">
            <span>Custom Display Title (optional)</span>
            <div className="cd-field-input">
              <input
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="Auto-detected from Google Drive if left blank"
              />
            </div>
          </label>

          {error && <div className="cd-modal-error">{error}</div>}

          <div className="cd-modal-footer">
            <button type="button" className="cd-btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="cd-btn-primary"
              disabled={loading || !urlInput.trim()}
            >
              {loading ? <Loader2 size={17} className="cd-spin" /> : <Play size={17} fill="currentColor" />}
              <span>{loading ? 'Probing Stream...' : 'Add & Stream Now'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
