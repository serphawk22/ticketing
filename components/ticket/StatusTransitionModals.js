'use client';

import { useCallback, useRef, useState } from 'react';

const PR_URL_REGEX = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/i;

/**
 * Shared hook + modal pair for ticket status transitions that require a PR link,
 * QA Testing reason, or GitHub PR merge verification before closing.
 */
export function useStatusTransitionModals() {
  const [activeTicket, setActiveTicket] = useState(null);

  const [isPrModalOpen, setIsPrModalOpen] = useState(false);
  const [prModalUrl, setPrModalUrl] = useState('');
  const [prModalReason, setPrModalReason] = useState('');
  const [prModalTargetStatus, setPrModalTargetStatus] = useState(null);
  const [prModalLoading, setPrModalLoading] = useState(false);
  const [prModalError, setPrModalError] = useState('');

  const [isClosureModalOpen, setIsClosureModalOpen] = useState(false);
  const [closureReason, setClosureReason] = useState('');
  const [closureLoading, setClosureLoading] = useState(false);
  const [closureError, setClosureError] = useState('');
  const [closurePrStatus, setClosurePrStatus] = useState({
    checking: false,
    merged: null,
    state: null,
    error: null,
  });

  const confirmCallbackRef = useRef(null);
  const cancelCallbackRef = useRef(null);

  const closePrModal = useCallback(() => {
    setIsPrModalOpen(false);
    const onCancel = cancelCallbackRef.current;
    confirmCallbackRef.current = null;
    cancelCallbackRef.current = null;
    if (onCancel) onCancel();
  }, []);

  const closeClosureModal = useCallback(() => {
    setIsClosureModalOpen(false);
    const onCancel = cancelCallbackRef.current;
    confirmCallbackRef.current = null;
    cancelCallbackRef.current = null;
    if (onCancel) onCancel();
  }, []);

  const openPrModal = useCallback((ticket, targetStatus = null, onConfirm = null, onCancel = null) => {
    setActiveTicket(ticket || null);
    setPrModalUrl(ticket?.pr_url || '');
    setPrModalReason('');
    setPrModalTargetStatus(targetStatus);
    setPrModalError('');
    confirmCallbackRef.current = onConfirm;
    cancelCallbackRef.current = onCancel;
    setIsPrModalOpen(true);
  }, []);

  const openClosureModal = useCallback(async (ticket, onConfirm = null, onCancel = null) => {
    setActiveTicket(ticket || null);
    setIsClosureModalOpen(true);
    setClosureReason('');
    setClosureError('');
    confirmCallbackRef.current = onConfirm;
    cancelCallbackRef.current = onCancel;
    setClosurePrStatus({
      checking: true,
      merged: ticket?.github_pr_merged !== undefined ? ticket.github_pr_merged : null,
      state: ticket?.github_pr_state || null,
      error: null,
    });

    try {
      const res = await fetch('/api/github/verify-pr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: ticket.id, pr_url: ticket.pr_url }),
      });
      const data = await res.json();
      if (res.ok && data.verified) {
        setClosurePrStatus({
          checking: false,
          merged: data.merged,
          state: data.state,
          error: null,
        });
      } else {
        setClosurePrStatus({
          checking: false,
          merged: null,
          state: null,
          error: data.error || 'Unable to verify PR with GitHub API',
        });
      }
    } catch (err) {
      setClosurePrStatus({
        checking: false,
        merged: null,
        state: null,
        error: err.message || 'GitHub API connection failed',
      });
    }
  }, []);

  const requestStatusChange = useCallback(
    async (ticket, newStatus, onConfirmPatch, onCancel = null) => {
      if (newStatus === 'resolved' && !ticket?.pr_url) {
        openPrModal(ticket, 'resolved', onConfirmPatch, onCancel);
        return { prompted: true };
      }
      if (newStatus === 'closed') {
        if (!ticket?.pr_url) {
          openPrModal(ticket, 'closed', onConfirmPatch, onCancel);
          return { prompted: true };
        }
        await openClosureModal(ticket, onConfirmPatch, onCancel);
        return { prompted: true };
      }
      if (onConfirmPatch) {
        await onConfirmPatch({ status: newStatus });
      }
      return { prompted: false };
    },
    [openPrModal, openClosureModal]
  );

  const handleConfirmPrSubmit = useCallback(async () => {
    const trimmed = prModalUrl.trim();
    const trimmedReason = prModalReason.trim();

    if (trimmed) {
      const prMatch = PR_URL_REGEX.exec(trimmed);
      if (!prMatch) {
        setPrModalError('Invalid GitHub Pull Request URL format. Expected: https://github.com/:owner/:repo/pull/:number');
        return;
      }
      if (activeTicket?.repository_owner && activeTicket?.repository_name) {
        if (
          prMatch[1].toLowerCase() !== activeTicket.repository_owner.toLowerCase() ||
          prMatch[2].toLowerCase() !== activeTicket.repository_name.toLowerCase()
        ) {
          setPrModalError(
            `Pull Request belongs to repository "${prMatch[1]}/${prMatch[2]}", but ticket is assigned to "${activeTicket.repository_owner}/${activeTicket.repository_name}".`
          );
          return;
        }
      }
    } else if (prModalTargetStatus === 'resolved') {
      if (!trimmedReason) {
        setPrModalError('Please enter a reason for moving this ticket to QA Testing without a Pull Request.');
        return;
      }
    } else if (prModalTargetStatus === 'closed') {
      if (!trimmedReason) {
        setPrModalError('Please enter a reason for closing this ticket without a Pull Request.');
        return;
      }
    } else {
      setPrModalError('Please enter a GitHub Pull Request URL.');
      return;
    }

    setPrModalLoading(true);
    setPrModalError('');
    try {
      const payload =
        prModalTargetStatus === 'resolved'
          ? {
              status: 'resolved',
              pr_url: trimmed || null,
              qa_reason: trimmedReason || null,
              expected_status: activeTicket?.status,
              expected_pr_url: activeTicket?.pr_url,
            }
          : prModalTargetStatus === 'closed'
          ? {
              status: 'closed',
              pr_url: trimmed || null,
              closure_reason: trimmedReason || null,
              expected_status: activeTicket?.status,
              expected_pr_url: activeTicket?.pr_url,
            }
          : { pr_url: trimmed };
      const onConfirm = confirmCallbackRef.current;
      if (onConfirm) {
        await onConfirm(payload);
      }
      confirmCallbackRef.current = null;
      cancelCallbackRef.current = null;
      setIsPrModalOpen(false);
    } catch (err) {
      setPrModalError(err.message || 'Failed to update ticket.');
    } finally {
      setPrModalLoading(false);
    }
  }, [activeTicket, prModalTargetStatus, prModalUrl, prModalReason]);

  const handleConfirmClosure = useCallback(async () => {
    const isMerged = closurePrStatus.merged === 1;
    const trimmedReason = closureReason.trim();

    if (!isMerged && !trimmedReason) {
      setClosureError(
        'A closure reason is mandatory when closing a ticket with an unmerged or unverified Pull Request.'
      );
      return;
    }

    setClosureLoading(true);
    setClosureError('');
    try {
      const onConfirm = confirmCallbackRef.current;
      if (onConfirm) {
        await onConfirm({
          status: 'closed',
          closure_reason: trimmedReason,
          expected_status: activeTicket?.status,
          expected_pr_url: activeTicket?.pr_url,
        });
      }
      confirmCallbackRef.current = null;
      cancelCallbackRef.current = null;
      setIsClosureModalOpen(false);
    } catch (err) {
      setClosureError(err.message || 'Failed to close ticket.');
    } finally {
      setClosureLoading(false);
    }
  }, [activeTicket, closurePrStatus.merged, closureReason]);

  return {
    requestStatusChange,
    openPrModal,
    modalProps: {
      ticket: activeTicket,
      isPrModalOpen,
      prModalUrl,
      setPrModalUrl,
      prModalReason,
      setPrModalReason,
      prModalTargetStatus,
      prModalLoading,
      prModalError,
      closePrModal,
      handleConfirmPrSubmit,
      isClosureModalOpen,
      closureReason,
      setClosureReason,
      closureLoading,
      closureError,
      closurePrStatus,
      closeClosureModal,
      handleConfirmClosure,
    },
  };
}

export default function StatusTransitionModals({
  ticket,
  isPrModalOpen,
  prModalUrl,
  setPrModalUrl,
  prModalReason,
  setPrModalReason,
  prModalTargetStatus,
  prModalLoading,
  prModalError,
  closePrModal,
  handleConfirmPrSubmit,
  isClosureModalOpen,
  closureReason,
  setClosureReason,
  closureLoading,
  closureError,
  closurePrStatus,
  closeClosureModal,
  handleConfirmClosure,
}) {
  return (
    <>
      {isPrModalOpen && ticket && (
        <div
          className="modal-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(9, 30, 66, 0.54)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
          onClick={() => !prModalLoading && closePrModal()}
        >
          <div
            className="modal-card"
            style={{
              background: '#fff',
              borderRadius: '8px',
              padding: '24px',
              width: '480px',
              maxWidth: '92vw',
              boxShadow: '0 8px 16px rgba(9, 30, 66, 0.25)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 8px 0', fontSize: '18px', fontWeight: 600 }}>
              {prModalTargetStatus === 'resolved'
                ? 'Move Ticket to QA Testing'
                : prModalTargetStatus === 'closed'
                ? 'Close Work Item'
                : ticket.pr_url
                ? 'Update GitHub Pull Request'
                : 'Link GitHub Pull Request'}
            </h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: 'var(--muted, #666)', lineHeight: 1.4 }}>
              {prModalTargetStatus === 'resolved'
                ? 'You can link a GitHub Pull Request. If this ticket does not have a Pull Request, provide a reason below to proceed to QA Testing.'
                : prModalTargetStatus === 'closed'
                ? 'Link a GitHub Pull Request before closing. If this ticket does not have a Pull Request, provide a closure reason below.'
                : 'Link a GitHub Pull Request to this ticket.'}
            </p>

            <div style={{ background: '#f4f5f7', padding: '10px 12px', borderRadius: '4px', marginBottom: '16px', fontSize: '12px' }}>
              <div>
                <strong>Assigned Repository:</strong>{' '}
                {ticket.repository_owner && ticket.repository_name
                  ? `${ticket.repository_owner}/${ticket.repository_name}`
                  : 'None (Optional)'}
              </div>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
                GitHub Pull Request URL {prModalTargetStatus === 'resolved' || prModalTargetStatus === 'closed' ? '(Optional)' : '*'}
              </label>
              <input
                type="url"
                value={prModalUrl}
                onChange={(e) => setPrModalUrl(e.target.value)}
                disabled={prModalLoading}
                placeholder={
                  ticket.repository_owner && ticket.repository_name
                    ? `https://github.com/${ticket.repository_owner}/${ticket.repository_name}/pull/123`
                    : 'https://github.com/owner/repo/pull/123'
                }
                style={{
                  width: '100%',
                  padding: '8px',
                  borderRadius: '4px',
                  border: '1px solid var(--border, #dfe1e6)',
                  fontSize: '13px',
                  boxSizing: 'border-box',
                }}
              />
              <span style={{ fontSize: '11px', color: 'var(--muted, #666)', marginTop: '4px', display: 'block' }}>
                Format: https://github.com/:owner/:repo/pull/:number
              </span>
            </div>

            {((prModalTargetStatus === 'resolved' && !prModalUrl.trim()) || prModalTargetStatus === 'closed') && (
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
                  {prModalTargetStatus === 'closed'
                    ? prModalUrl.trim()
                      ? 'Closure Reason (Optional — required if PR is unmerged)'
                      : 'Reason for Closing without Pull Request *'
                    : 'Reason for QA without Pull Request *'}
                </label>
                <textarea
                  value={prModalReason}
                  onChange={(e) => setPrModalReason(e.target.value)}
                  disabled={prModalLoading}
                  rows={3}
                  placeholder={
                    prModalTargetStatus === 'closed'
                      ? prModalUrl.trim()
                        ? 'Optional closure notes (required if the linked PR is unmerged or unverified)...'
                        : 'Explain why this ticket is being closed without a PR (e.g. duplicate, won’t fix, documentation, no repo)...'
                      : 'Explain why this ticket is moving to QA without a PR (e.g. documentation, design update, manual setup, no repo)...'
                  }
                  style={{
                    width: '100%',
                    padding: '8px',
                    borderRadius: '4px',
                    border: '1px solid var(--border, #dfe1e6)',
                    fontSize: '13px',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                  }}
                />
              </div>
            )}

            {prModalError && (
              <div
                style={{
                  color: '#de350b',
                  fontSize: '13px',
                  marginBottom: '16px',
                  background: '#ffebe6',
                  padding: '8px 12px',
                  borderRadius: '4px',
                  border: '1px solid #ffbdad',
                }}
              >
                {prModalError}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={prModalLoading}
                onClick={closePrModal}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={
                  prModalLoading ||
                  (prModalTargetStatus === 'resolved' || prModalTargetStatus === 'closed'
                    ? !prModalUrl.trim() && !prModalReason.trim()
                    : !prModalUrl.trim())
                }
                onClick={handleConfirmPrSubmit}
              >
                {prModalLoading
                  ? prModalTargetStatus === 'closed'
                    ? 'Closing…'
                    : 'Saving…'
                  : prModalTargetStatus === 'resolved'
                  ? 'Move to QA'
                  : prModalTargetStatus === 'closed'
                  ? 'Confirm & Close'
                  : 'Link PR'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isClosureModalOpen && ticket && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(9, 30, 66, 0.54)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
          onClick={() => !closureLoading && closeClosureModal()}
        >
          <div
            className="modal-card"
            style={{
              background: '#fff',
              borderRadius: '8px',
              padding: '24px',
              width: '500px',
              maxWidth: '92vw',
              boxShadow: '0 8px 16px rgba(9, 30, 66, 0.25)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 8px 0', fontSize: '18px', fontWeight: 600 }}>
              Close Work Item
            </h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: 'var(--muted, #666)', lineHeight: 1.4 }}>
              Verify GitHub Pull Request status before transitioning to <strong>Closed</strong>.
            </p>

            <div style={{ background: '#f4f5f7', padding: '12px', borderRadius: '6px', marginBottom: '16px', fontSize: '13px' }}>
              <div style={{ marginBottom: '6px' }}>
                <strong>Linked PR:</strong>{' '}
                <a
                  href={ticket.pr_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--primary, #0052cc)', textDecoration: 'none' }}
                >
                  {ticket.pr_url}
                </a>
              </div>

              {closurePrStatus.checking ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--muted, #666)' }}>
                  <span>Verifying Pull Request merge status with GitHub…</span>
                </div>
              ) : closurePrStatus.merged === 1 ? (
                <div style={{ color: '#006644', background: '#e3fcef', padding: '8px 10px', borderRadius: '4px', border: '1px solid #abf5d1', marginTop: '6px' }}>
                  ✓ <strong>PR Verified Merged:</strong> Pull Request is confirmed merged in GitHub. You may proceed with normal closure.
                </div>
              ) : closurePrStatus.merged === 0 ? (
                <div style={{ color: '#bf2600', background: '#ffebe6', padding: '8px 10px', borderRadius: '4px', border: '1px solid #ffbdad', marginTop: '6px' }}>
                  ⚠️ <strong>Unmerged Pull Request:</strong> The linked GitHub Pull Request has <em>not</em> been merged. A mandatory closure reason is required.
                </div>
              ) : (
                <div style={{ color: '#8250df', background: '#f5f0ff', padding: '8px 10px', borderRadius: '4px', border: '1px solid #d8b9ff', marginTop: '6px' }}>
                  ⚠️ <strong>Merge Status Unknown:</strong> {closurePrStatus.error || 'GitHub merge status could not be verified'}. A mandatory closure reason is required.
                </div>
              )}
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
                Closure Reason {closurePrStatus.merged === 1 ? '(Optional)' : <span style={{ color: '#de350b' }}>* (Mandatory)</span>}
              </label>
              <textarea
                value={closureReason}
                onChange={(e) => setClosureReason(e.target.value)}
                disabled={closureLoading}
                rows={3}
                placeholder={
                  closurePrStatus.merged === 1
                    ? 'Optional closure summary or sign-off notes…'
                    : 'Explain why this work item is being closed with an unmerged or unverified Pull Request…'
                }
                style={{
                  width: '100%',
                  padding: '8px',
                  borderRadius: '4px',
                  border: '1px solid var(--border, #dfe1e6)',
                  fontSize: '13px',
                  boxSizing: 'border-box',
                  resize: 'vertical',
                }}
              />
            </div>

            {closureError && (
              <div
                style={{
                  color: '#de350b',
                  fontSize: '13px',
                  marginBottom: '16px',
                  background: '#ffebe6',
                  padding: '8px 12px',
                  borderRadius: '4px',
                  border: '1px solid #ffbdad',
                }}
              >
                {closureError}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={closureLoading}
                onClick={closeClosureModal}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={closureLoading || (closurePrStatus.merged !== 1 && !closureReason.trim())}
                onClick={handleConfirmClosure}
              >
                {closureLoading ? 'Closing…' : 'Confirm & Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
