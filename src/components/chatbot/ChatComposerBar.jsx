import React, { useRef, useLayoutEffect } from 'react';
import ImageGenerationService from '../../services/imageGenerationService';
import ChatComposerCard from './ChatComposerCard';

const ChatComposerBar = React.memo(function ChatComposerBar({
  hasMessages,
  handleSendMessage,
  isTokenUsageLimited,
  userLanguage,
  countdownFullText,
  activeFile,
  onViewActiveFile,
  setActiveFile,
  showAlert,
  showSlashMenu,
  setShowSlashMenu,
  SLASH_COMMANDS,
  inputValue,
  setInputValue,
  slashSelectedIndex,
  setSlashSelectedIndex,
  textareaElementRef,
  uploadedFiles,
  uploadedImages,
  setUploadedImages,
  attachmentQueueMinimized,
  setAttachmentQueueMinimized,
  clearAllAttachments,
  removeUploadedFile,
  removeUploadedImage,
  hdUpscalingMap,
  setHdUpscalingMap,
  textQueue,
  setTextQueue,
  handleTextQueueItemClick,
  handleRemoveTextItem,
  getConvLoading,
  handleImageUpload,
  handleFileUpload,
  scheduleTextareaResize,
  handlePaste,
  showInputMenu,
  setShowInputMenu,
  showModelMenu,
  setShowModelMenu,
  loading,
  currentModelObj,
  handleOpenCamera,
  setShowGlobalMemorySettings,
  selectedModel,
  setSelectedModel,
  isReasoningCapable,
  isReasoningEnabled,
  reasoningByModel,
  toggleReasoning,
  isSttListening,
  toggleSpeechToText,
  isAutoVoiceEnabled,
  handleToggleAutoVoice,
  handleStopStreaming,
}) {
  const formRef = useRef(null);
  const prevHasMessagesRef = useRef(hasMessages);

  // Liquid-smooth FLIP glide from Greeting center down to bottom dock on first message send!
  useLayoutEffect(() => {
    const wasEmpty = !prevHasMessagesRef.current;
    prevHasMessagesRef.current = hasMessages;
    if (!hasMessages || !wasEmpty || !formRef.current || typeof window === 'undefined') return;

    const fromRect = window.__dpnHeroComposerFromRect;
    window.__dpnHeroComposerFromRect = null;
    if (!fromRect || Date.now() - (fromRect.ts || 0) > 1500) return;

    const el = formRef.current;
    const targetRect = el.getBoundingClientRect();
    const deltaY = fromRect.top - targetRect.top;
    if (!Number.isFinite(deltaY) || Math.abs(deltaY) < 24) return;

    el.style.transition = 'none';
    el.style.willChange = 'transform';
    el.style.transform = `translate3d(0, ${Math.round(deltaY)}px, 0)`;
    // Force layout flush so the transition starts cleanly from exact center pixel
    void el.getBoundingClientRect();

    el.style.transition = 'transform 0.64s cubic-bezier(0.22, 1, 0.36, 1)';
    el.style.transform = 'translate3d(0, 0, 0)';

    const cleanup = setTimeout(() => {
      if (formRef.current) {
        formRef.current.style.transition = '';
        formRef.current.style.transform = '';
        formRef.current.style.willChange = '';
      }
    }, 680);

    return () => clearTimeout(cleanup);
  }, [hasMessages]);

  if (!hasMessages) return null;

  const isConvLoading = getConvLoading();
  const isTokenLimited = isTokenUsageLimited();

  return (
    <form ref={formRef} className="input-form" onSubmit={handleSendMessage}>
      {/* Token Limit Popup Banner directly above input text */}
      {isTokenLimited && (
        <div className="token-limit-above-input-banner">
          <div className="token-banner-content">
            <span className="token-banner-icon">🔒</span>
            <span className="token-banner-text">
              {userLanguage === 'id'
                ? 'Maaf, Anda kehabisan token penggunaan.'
                : 'Sorry, you ran out of usage tokens.'}
            </span>
            <span className="token-banner-countdown">
              ⏳ {userLanguage === 'id' ? 'Reset dalam' : 'Reset in'} {countdownFullText || '04:00:00'}
            </span>
          </div>
        </div>
      )}

      {/* Mode & Active File Indicator Badge */}
      {activeFile && (
        <div className="active-file-indicator-pill">
          <span className="active-file-icon">📄</span>
          <span className="active-file-name" title={activeFile.name}>{activeFile.name}</span>
          <button
            type="button"
            className="open-in-editor-btn"
            onClick={() => onViewActiveFile?.(activeFile)}
            title={userLanguage === 'id' ? 'Buka di File Viewer' : 'Open in File Viewer'}
          >
            <i className="fas fa-eye"></i>
          </button>
          <button
            type="button"
            className="clear-active-file-btn"
            onClick={() => {
              setActiveFile(null);
              showAlert(userLanguage === 'id' ? 'Berkas dinonaktifkan' : 'File deactivated', 'info');
            }}
            title={userLanguage === 'id' ? 'Tutup berkas' : 'Close file'}
          >
            ✕
          </button>
        </div>
      )}

      {/* Slash Command Autocomplete Popover */}
      {showSlashMenu && (() => {
        const filtered = SLASH_COMMANDS.filter(cmd =>
          cmd.command.toLowerCase().startsWith(inputValue.toLowerCase())
        );
        if (filtered.length === 0) return null;
        return (
          <div className="slash-commands-popover">
            <div className="popover-header">
              <span>⚡ {userLanguage === 'id' ? 'Perintah AI Agent' : 'AI Agent Commands'}</span>
            </div>
            <div className="popover-list">
              {filtered.map((cmd, idx) => (
                <button
                  key={cmd.command}
                  type="button"
                  className={`popover-item ${idx === slashSelectedIndex ? 'active' : ''}`}
                  onClick={() => {
                    setInputValue(cmd.command + ' ');
                    setShowSlashMenu(false);
                    if (textareaElementRef.current) {
                      textareaElementRef.current.focus();
                    }
                  }}
                >
                  <span className="popover-cmd">{cmd.command}</span>
                  <span className="popover-desc">
                    {userLanguage === 'id' ? cmd.desc_id : cmd.desc_en}
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Pure Square Photo Queue Row — Clean, Minimal, Modern Animations */}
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

      {/* Uploaded Document Files Display */}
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
                type="button"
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
                    type="button"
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

      {/* Minimalist Editable Pasted Text Preview Cards */}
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
                onClick={() => handleTextQueueItemClick(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleTextQueueItemClick(item);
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
                      onClick={() => handleTextQueueItemClick(item)}
                      title={userLanguage === 'id' ? 'Edit teks' : 'Edit text'}
                    >
                      <i className="fa-regular fa-pen-to-square" />
                    </button>
                    <button
                      type="button"
                      className="dpn-paste-btn is-remove"
                      onClick={() => handleRemoveTextItem(item.id)}
                      title={userLanguage === 'id' ? 'Hapus teks' : 'Remove text'}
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
              onClick={() => setTextQueue([])}
            >
              {userLanguage === 'id' ? 'Hapus semua' : 'Clear all'}
            </button>
          )}
        </div>
      )}

      <ChatComposerCard
        isConvLoading={isConvLoading}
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
        handleStopStreaming={handleStopStreaming}
        showInputMenu={showInputMenu}
        setShowInputMenu={setShowInputMenu}
        showModelMenu={showModelMenu}
        setShowModelMenu={setShowModelMenu}
        showSlashMenu={showSlashMenu}
        setShowSlashMenu={setShowSlashMenu}
        SLASH_COMMANDS={SLASH_COMMANDS}
        slashSelectedIndex={slashSelectedIndex}
        setSlashSelectedIndex={setSlashSelectedIndex}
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
        attachmentQueueMinimized={attachmentQueueMinimized}
        setAttachmentQueueMinimized={setAttachmentQueueMinimized}
        enableDragDrop
        showStopWhenLoading
        onAfterFocus={() => {
          const container = document.querySelector('.messages-container');
          const savedScroll = container ? container.scrollTop : 0;
          window.scrollTo(0, 0);
          document.body.scrollTop = 0;
          requestAnimationFrame(() => {
            window.scrollTo(0, 0);
            if (container) container.scrollTop = savedScroll;
          });
          setTimeout(() => {
            window.scrollTo(0, 0);
            if (container) container.scrollTop = savedScroll;
          }, 60);
        }}
      />
    </form>
  );
});

export default ChatComposerBar;
