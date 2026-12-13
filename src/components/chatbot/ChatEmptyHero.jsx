// ============================================================
// Deepernova AI ChatBot — Memoized Empty Hero State Component
// ============================================================
import React from 'react';
import { DEEPERNOVA_MODELS } from './chatConstants';
import ChatComposerCard from './ChatComposerCard';

export const ChatEmptyHero = React.memo(({
  userLanguage = 'id',
  aiGreeting = '',
  isPrivateChat = false,
  uploadedFiles = [],
  uploadedImages = [],
  attachmentQueueMinimized = false,
  setAttachmentQueueMinimized,
  clearAllAttachments,
  removeUploadedFile,
  removeUploadedImage,
  isConvGenerating = false,
  textareaElementRef,
  inputValue = '',
  setInputValue,
  scheduleTextareaResize,
  textQueue = [],
  setTextQueue,
  handleTextQueueItemClick,
  handleRemoveTextItem,
  handleSendMessage,
  handlePaste,
  handleImageUpload,
  handleFileUpload,
  isTokenLimited = false,
  showInputMenu = false,
  setShowInputMenu,
  showModelMenu = false,
  setShowModelMenu,
  loading = false,
  currentModelObj = DEEPERNOVA_MODELS[0],
  selectedModel,
  setSelectedModel,
  isReasoningCapable = false,
  isReasoningEnabled = true,
  reasoningByModel = {},
  toggleReasoning,
  isSttListening = false,
  toggleSpeechToText,
  isAutoVoiceEnabled = false,
  handleToggleAutoVoice,
  handleOpenCamera,
  setShowGlobalMemorySettings
}) => {
  const defaultGreeting =
    userLanguage === 'zh'
      ? '现在想聊些什么？'
      : userLanguage === 'id'
        ? 'Mau ngobrolin apa sekarang?'
        : 'What would you like to talk about?';
  const headingText = (aiGreeting && aiGreeting.trim()) || defaultGreeting;

  return (
    <div className="meta-hero-empty-state dpn-winter-greeting">
      <img
        src="/assets/winter/christmas-garland.svg"
        className="dpn-winter-garland"
        alt=""
        aria-hidden="true"
        draggable="false"
      />
      <div className="dpn-winter-snow" aria-hidden="true">
        {Array.from({ length: 22 }).map((_, i) => <i key={i} />)}
      </div>
      <img
        src="/assets/winter/ice-mountains.svg"
        className="dpn-winter-mountains"
        alt=""
        aria-hidden="true"
        draggable="false"
      />
      <div className="dpn-winter-snowdrift" aria-hidden="true" />
      <div className="dpn-winter-forest" aria-hidden="true">
        {Array.from({ length: 11 }).map((_, i) => (
          <span className="dpn-svg-pine-wrap" key={i}>
            <img src="/assets/winter/christmas-pine.svg" alt="" draggable="false" />
          </span>
        ))}
      </div>
      <div className="meta-hero-header-wrap">
        {isPrivateChat && (
          <div className="meta-hero-private-pill">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
            <span>
              {userLanguage === 'zh'
                ? '隐私模式 · 对话不保存'
                : userLanguage === 'id'
                  ? 'Private Chat · Tidak disimpan ke riwayat'
                  : 'Private Chat · Not saved to history'}
            </span>
          </div>
        )}
        <h1 className="meta-hero-heading">{headingText}</h1>
      </div>

      {uploadedImages.length > 0 && (
        <div className="dpn-photo-queue-row" aria-label="Antrian Foto">
          {uploadedImages.map((image) => {
            const isUploading = image.status === 'uploading' || image.status === 'queued' || image.status === 'analyzing';
            const isReady = image.status === 'analyzed';
            const isError = image.status === 'error';
            return (
              <div
                key={image.id}
                className={`dpn-photo-tile ${isUploading ? 'is-uploading' : ''} ${isReady ? 'is-ready' : ''} ${isError ? 'is-error' : ''}`}
              >
                <img src={image.dataUrl || image.publicUrl} alt={image.fileName || 'Foto'} />
                {isUploading && (
                  <div className="dpn-photo-tile-loader" aria-label="Mengunggah">
                    <span className="dpn-photo-spinner" />
                  </div>
                )}
                {isReady && (
                  <span className="dpn-photo-ready-badge" aria-hidden="true">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </span>
                )}
                <button
                  type="button"
                  className="dpn-photo-remove-btn"
                  onClick={() => removeUploadedImage(image.id)}
                  title={userLanguage === 'id' ? 'Hapus foto' : 'Remove photo'}
                  aria-label={userLanguage === 'id' ? 'Hapus foto' : 'Remove photo'}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}

      {uploadedFiles.length > 0 && (
        <div className={`uploaded-attachments-container${attachmentQueueMinimized ? ' minimized' : ''}`}>
          <div className="uploaded-attachments-header">
            <span>📦 {uploadedFiles.length} {userLanguage === 'id' ? 'file' : 'file'}{uploadedFiles.length !== 1 ? 's' : ''}</span>
            <div className="uploaded-attachments-header-actions">
              <button
                className="minimize-files-btn"
                type="button"
                onClick={() => setAttachmentQueueMinimized(!attachmentQueueMinimized)}
                title={attachmentQueueMinimized ? (userLanguage === 'id' ? 'Perluas' : 'Expand') : (userLanguage === 'id' ? 'Perkecil' : 'Minimize')}
              >
                {attachmentQueueMinimized ? '▶' : '▼'}
              </button>
              <button
                className="clear-files-btn"
                onClick={clearAllAttachments}
                title={userLanguage === 'id' ? 'Hapus semua lampiran' : 'Clear all attachments'}
              >
                ✕
              </button>
            </div>
          </div>
          {!attachmentQueueMinimized && (
            <div className="uploaded-attachments-list">
              {uploadedFiles.map(file => (
                <div key={file.id} className="uploaded-file-chip">
                  <span className="file-icon">📄</span>
                  <div className="file-info">
                    <span className="file-name">{file.name}</span>
                    <span className="file-meta">{file.size}KB · {file.tokens} tokens</span>
                  </div>
                  <button
                    className="remove-file-btn"
                    onClick={() => removeUploadedFile(file.id)}
                    title={userLanguage === 'id' ? 'Hapus file' : 'Remove file'}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {textQueue.length > 0 && (
        <div className="dpn-paste-strip">
          {textQueue.map((item) => {
            const txt = String(item.content || '');
            const lineCount = txt ? txt.split(/\r?\n/).length : 0;
            const snippet = txt.replace(/\s+/g, ' ').trim();
            return (
              <div
                key={item.id}
                className="dpn-paste-card"
                onClick={() => handleTextQueueItemClick?.(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleTextQueueItemClick?.(item);
                  }
                }}
                title={userLanguage === 'id' ? 'Klik untuk melihat & mengedit salinan teks' : 'Click to preview & edit pasted text'}
              >
                <div className="dpn-paste-card-head">
                  <span className="dpn-paste-badge">
                    {userLanguage === 'zh' ? '粘贴文本' : userLanguage === 'id' ? 'Salinan' : 'Pasted'}
                  </span>
                  <span className="dpn-paste-meta">
                    {lineCount} {userLanguage === 'id' ? 'baris' : 'lines'} · {txt.length} {userLanguage === 'id' ? 'kar' : 'ch'}
                  </span>
                  <div className="dpn-paste-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="dpn-paste-btn"
                      onClick={() => handleTextQueueItemClick?.(item)}
                      title={userLanguage === 'id' ? 'Edit salinan' : 'Edit text'}
                    >
                      <i className="fa-regular fa-pen-to-square" />
                    </button>
                    <button
                      type="button"
                      className="dpn-paste-btn is-remove"
                      onClick={() => handleRemoveTextItem?.(item.id)}
                      title={userLanguage === 'id' ? 'Hapus' : 'Remove'}
                    >
                      ✕
                    </button>
                  </div>
                </div>
                <div className="dpn-paste-snippet">
                  {snippet.slice(0, 110)}{snippet.length > 110 ? '…' : ''}
                </div>
              </div>
            );
          })}
          {textQueue.length > 1 && (
            <button
              type="button"
              className="dpn-paste-clear-all"
              onClick={() => setTextQueue?.([])}
            >
              {userLanguage === 'id' ? 'Hapus semua' : 'Clear all'}
            </button>
          )}
        </div>
      )}

      <ChatComposerCard
        extraClassName="meta-hero-claude-input"
        isConvLoading={isConvGenerating}
        isTokenLimited={isTokenLimited}
        userLanguage={userLanguage}
        inputValue={inputValue}
        setInputValue={setInputValue}
        textareaElementRef={textareaElementRef}
        scheduleTextareaResize={scheduleTextareaResize}
        handleSendMessage={handleSendMessage}
        handlePaste={handlePaste}
        handleImageUpload={handleImageUpload}
        handleFileUpload={handleFileUpload}
        handleOpenCamera={handleOpenCamera}
        showInputMenu={showInputMenu}
        setShowInputMenu={setShowInputMenu}
        showModelMenu={showModelMenu}
        setShowModelMenu={setShowModelMenu}
        loading={loading}
        currentModelObj={currentModelObj}
        selectedModel={selectedModel}
        setSelectedModel={setSelectedModel}
        isReasoningCapable={isReasoningCapable}
        isReasoningEnabled={isReasoningEnabled}
        reasoningByModel={reasoningByModel}
        toggleReasoning={toggleReasoning}
        isSttListening={isSttListening}
        toggleSpeechToText={toggleSpeechToText}
        isAutoVoiceEnabled={isAutoVoiceEnabled}
        handleToggleAutoVoice={handleToggleAutoVoice}
        setShowGlobalMemorySettings={setShowGlobalMemorySettings}
        textQueue={textQueue}
        uploadedFiles={uploadedFiles}
        uploadedImages={uploadedImages}
        syncHeroRef
        onAfterFocus={() => {
          window.scrollTo(0, 0);
          document.body.scrollTop = 0;
        }}
      />
    </div>
  );
});

export default ChatEmptyHero;

