'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import TicketCard from './TicketCard';
import TicketDetailModal from './ticket/TicketDetailModal';
import StatusTransitionModals, { useStatusTransitionModals } from './ticket/StatusTransitionModals';
import { mergeArchiveChange } from './archiveChange';
import useTicketModal from './useTicketModal';
import CreateTicketModal from './CreateTicketModal';
import ProjectModal from './ProjectModal';
import AppShell from './AppShell';
import Avatar from './Avatar';
import ProjectTabs from './ProjectTabs';
import TodayByDeveloper from './TodayByDeveloper';
import {
  STATUS_META,
  STATUS_ORDER,
  PRIORITY_META,
  PRIORITY_ORDER,
} from './meta';

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export default function Board({
  initialTickets,
  initialProjects,
  initialEmployees,
  currentUser,
  currentEmployeeId = null,
  today,
  clientRequests = false,
}) {
  const [tickets, setTickets] = useState(initialTickets);
  const [projects, setProjects] = useState(initialProjects);
  const [employees, setEmployees] = useState(initialEmployees);
  const [projectId, setProjectId] = useState('all');
  const [showModal, setShowModal] = useState(false);
  // Set when a task is being created straight from a person's row in the
  // Today's work summary, so it is assigned to them and due today.
  const [addForEmployee, setAddForEmployee] = useState(null);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [priority, setPriority] = useState('all');
  const [search, setSearch] = useState('');
  const [draggingId, setDraggingId] = useState(null);

  const isAdmin = currentUser.role === 'admin';
  const canCreate = isAdmin && !clientRequests;
  // Any signed-in user can move a ticket. Only reassignment and creation stay admin-only.
  const canMove = true;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialProject = params.get('project');
    const initialFilter = params.get('filter');
    if (initialProject && initialProject !== 'all') setProjectId(initialProject);
    if (initialFilter === 'mine') setFilter('mine');
  }, []);

  const handleProjectChange = useCallback((next) => {
    setProjectId(String(next));
    const url = next === 'all' ? window.location.pathname : `?project=${next}`;
    window.history.replaceState(null, '', url);
  }, []);

  // Ownership has to be checked against the employee record as well as the
  // account: a ticket created by an admin records `employee_id`, and the signed
  // in account has no employee column of its own.
  function isMine(t) {
    return (
      t.created_by === currentUser.id ||
      t.assigned_to === currentUser.id ||
      (currentEmployeeId != null && t.employee_id === currentEmployeeId)
    );
  }

  function matchesFilter(t) {
    if (filter === 'all') return true;
    return isMine(t);
  }

  function matchesProject(t) {
    if (projectId === 'all') return true;
    return String(t.project_id) === String(projectId);
  }

  function matchesSearch(t) {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.id).includes(q) ||
      t.title.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      (t.project_name || '').toLowerCase().includes(q) ||
      (t.employee_name || '').toLowerCase().includes(q)
    );
  }

  const visible = useMemo(
    () =>
      tickets.filter(
        (t) =>
          matchesFilter(t) &&
          matchesProject(t) &&
          matchesSearch(t) &&
          (priority === 'all' || t.priority === priority)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickets, filter, priority, search, projectId]
  );

  const myIssuesCount = useMemo(
    () => tickets.filter(isMine).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickets, currentUser.id, currentEmployeeId]
  );

  const projectCounts = useMemo(() => {
    const counts = {};
    for (const t of tickets) {
      if (t.project_id == null) continue;
      counts[t.project_id] = (counts[t.project_id] || 0) + 1;
    }
    return counts;
  }, [tickets]);

  const activeProject = useMemo(
    () => projects.find((p) => String(p.id) === String(projectId)) || null,
    [projects, projectId]
  );

  const statusModals = useStatusTransitionModals();
  const modal = useTicketModal({ visible, lookup: tickets });

  // The modal edits the ticket directly, so the board has to see the result
  // without a reload or it will show stale values behind the overlay.
  const applyTicketUpdate = useCallback((next) => {
    if (!next) return;
    setTickets((ts) => ts.map((t) => (t.id === next.id ? { ...t, ...next } : t)));
  }, []);

  function openModal(id) {
    const found = tickets.find((t) => t.id === id);
    modal.open(found || id);
  }

  async function updateStatus(id, status) {
    const ticket = tickets.find((t) => t.id === id);
    const applyPatch = async (payload) => {
      setError('');
      const previous = tickets;
      setTickets((ts) => ts.map((t) => (t.id === id ? { ...t, ...payload } : t)));

      try {
        const res = await fetch(`/api/tickets/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, source: 'board' }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Update failed.');
        setTickets((ts) =>
          ts.map((t) => (t.id === id ? (data.ticket || { ...t, ...payload }) : t))
        );
      } catch (e) {
        setTickets(previous);
        setError(e.message);
        throw e;
      }
    };

    if (ticket) {
      try {
        await statusModals.requestStatusChange(ticket, status, applyPatch);
      } catch {
        // Error state already set inside applyPatch / modal
      }
    } else {
      await applyPatch({ status }).catch(() => {});
    }
  }

  function handleDrop(targetStatus) {
    if (draggingId == null) return;
    updateStatus(draggingId, targetStatus);
    setDraggingId(null);
  }

  async function handleReassign(id, employeeId) {
    setError('');
    const previous = tickets;

    setTickets((ts) =>
      ts.map((t) => {
        if (t.id !== id) return t;
        const employee = employees.find((e) => e.id === Number(employeeId));
        return {
          ...t,
          employee_id: employee ? employee.id : null,
          employee_name: employee?.name || null,
          employee_email: employee?.email || null,
        };
      })
    );

    try {
      const res = await fetch(`/api/tickets/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_id: employeeId ? Number(employeeId) : null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reassignment failed.');
      if (data.ticket) {
        setTickets((ts) => ts.map((t) => (t.id === id ? data.ticket : t)));
      }
    } catch (e) {
      setTickets(previous);
      setError(e.message);
    }
  }

  async function refresh() {
    const [ticketsRes, projectsRes, employeesRes] = await Promise.all([
      fetch(clientRequests ? '/api/client-requests/tickets' : '/api/tickets'),
      fetch('/api/projects'),
      fetch('/api/employees'),
    ]);
    const ticketsData = await ticketsRes.json();
    const projectsData = await projectsRes.json();
    const employeesData = await employeesRes.json();
    if (ticketsRes.ok) setTickets(ticketsData.tickets);
    if (projectsRes.ok) setProjects(projectsData.projects);
    if (employeesRes.ok) setEmployees(employeesData.employees);
  }

  async function handleCreate() {
    setShowModal(false);
    await refresh();
  }

  async function handleProjectSave() {
    setShowProjectModal(false);
    setEditingProject(null);
    await refresh();
  }

  const total = visible.length;

  return (
    <AppShell
      currentUser={currentUser}
      projects={projects}
      projectCounts={projectCounts}
      employeeCount={employees.filter((e) => e.active).length}
      myIssuesCount={myIssuesCount}
      view={clientRequests ? 'client-requests' : 'board'}
      filter={filter}
      onFilterChange={setFilter}
      projectId={projectId}
      onProjectChange={handleProjectChange}
      onCreate={canCreate ? () => setShowModal(true) : null}
    >
      <div className="board">
        {error && (
          <div className="error-banner">
            <strong>Error:</strong> {error}
            <button type="button" onClick={() => setError('')}>
              Dismiss
            </button>
          </div>
        )}

        <div className="board-toolbar">
          <div className="toolbar-title">
            <nav className="breadcrumb" aria-label="Breadcrumb">
              {clientRequests ? (
                <>
                  <Link href="/client-requests">Client requests</Link>
                  <span className="breadcrumb-sep" aria-hidden="true">
                    /
                  </span>
                  <span>Board</span>
                </>
              ) : (
                <>
                  <Link href="/projects">Workspaces</Link>
                  {activeProject && (
                    <>
                      <span className="breadcrumb-sep" aria-hidden="true">
                        /
                      </span>
                      <span>{activeProject.name}</span>
                    </>
                  )}
                  {!activeProject && (
                    <>
                      <span className="breadcrumb-sep" aria-hidden="true">
                        /
                      </span>
                      <span>All issues</span>
                    </>
                  )}
                </>
              )}
            </nav>
            <div className="toolbar-title-row">
              {activeProject && !clientRequests && (
                <span
                  className="project-dot project-dot-lg"
                  style={{ background: activeProject.color }}
                  aria-hidden="true"
                />
              )}
              <h1>
                {clientRequests ? 'Client requests' : activeProject ? activeProject.name : 'Board'}
              </h1>
            </div>
            <p className="board-subtitle">
              {activeProject && !clientRequests && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => handleProjectChange('all')}
                >
                  All issues
                </button>
              )}
              {activeProject && !clientRequests && ' · '}
              {clientRequests && 'Requests raised by client accounts · '}
              {filter === 'mine' ? 'My tickets' : 'All tickets'} · {total}{' '}
              {total === 1 ? 'ticket' : 'tickets'}
            </p>
          </div>

          <div className="toolbar-actions">
            {canMove && <span className="drag-hint">Drag between columns</span>}

            {!isAdmin && (
              <span
                className="drag-hint"
                title="Reassigning tickets is limited to admins"
              >
                Raise your own from{' '}
                <Link href="/raise" className="drag-hint-link">
                  Raise a ticket
                </Link>
                · reassigning is admin-only
              </span>
            )}

            <div className="search-field">
              <SearchIcon />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tickets…"
                aria-label="Search tickets"
              />
            </div>

            <div className="select-field">
              <select
                value={projectId}
                onChange={(e) => handleProjectChange(e.target.value)}
                aria-label="Filter by project"
              >
                <option value="all">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronIcon />
            </div>

            <div className="select-field">
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                aria-label="Filter by priority"
              >
                <option value="all">All priorities</option>
                {PRIORITY_ORDER.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_META[p].label}
                  </option>
                ))}
              </select>
              <ChevronIcon />
            </div>

            {isAdmin && !clientRequests && (
              <button
                className="btn-secondary"
                onClick={() => {
                  setEditingProject(null);
                  setShowProjectModal(true);
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
                New project
              </button>
            )}

            {canCreate && (
              <button className="btn-primary" onClick={() => setShowModal(true)}>
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
                New ticket
              </button>
            )}
          </div>
        </div>

        {(activeProject || clientRequests) && (
          <ProjectTabs
            projectId={activeProject?.id || 'client-requests'}
            active="board"
            clientRequests={clientRequests}
          />
        )}

        {isAdmin && !activeProject && !clientRequests && (
          <TodayByDeveloper
            tickets={tickets}
            employees={employees}
            today={today}
            onOpenTicket={openModal}
            onAddTicket={setAddForEmployee}
          />
        )}

        <div className="board-columns">
          {STATUS_ORDER.map((status) => {
            const meta = STATUS_META[status];
            const columnTickets = visible.filter((t) => t.status === status);
            const droppable = canMove && draggingId != null;

            return (
              <div
                key={status}
                className={`column${droppable ? ' droppable' : ''}`}
                onDragOver={(e) => canMove && e.preventDefault()}
                onDrop={(e) => {
                  if (canMove) {
                    e.preventDefault();
                    handleDrop(status);
                  }
                }}
              >
                <div className="column-head">
                  <span className="column-name">{meta.label}</span>
                  <span className="column-count">{columnTickets.length}</span>
                </div>

                <div className="column-body">
                  {columnTickets.length === 0 ? (
                    <div className="column-empty">
                      {droppable ? 'Drop here' : 'No tickets in this column'}
                    </div>
                  ) : (
                    columnTickets.map((t) => (
                      <TicketCard
                        key={t.id}
                        ticket={t}
                        canUpdate={canMove}
                        employees={employees}
                        canReassign={isAdmin}
                        onDragStart={setDraggingId}
                        onDragEnd={() => setDraggingId(null)}
                        onUpdate={updateStatus}
                        onReassign={handleReassign}
                        isDragging={draggingId === t.id}
                        isActive={modal.selected?.id === t.id}
                        onOpen={openModal}
                      />
                    ))
                  )}
                </div>

                {canCreate && (
                  <button
                    className="column-create"
                    onClick={() => setShowModal(true)}
                  >
                    <span aria-hidden="true">+</span>
                    Create issue
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {canCreate && showModal && (
        <CreateTicketModal
          employees={employees}
          projects={projects}
          defaultProjectId={activeProject ? activeProject.id : ''}
          onClose={() => setShowModal(false)}
          onCreate={handleCreate}
        />
      )}

      {canCreate && addForEmployee && (
        <CreateTicketModal
          employees={employees}
          projects={projects}
          defaultEmployeeId={addForEmployee.id}
          defaultDueDate={today}
          onClose={() => setAddForEmployee(null)}
          onCreate={async () => {
            setAddForEmployee(null);
            await refresh();
          }}
        />
      )}

      {showProjectModal && (
        <ProjectModal
          project={editingProject}
          onClose={() => setShowProjectModal(false)}
          onSave={handleProjectSave}
        />
      )}

      {modal.selected && (
        <TicketDetailModal
          ticket={modal.selected}
          employees={employees}
          currentUser={currentUser}
          siblingTickets={tickets}
          canStep={modal.canStep}
          onClose={modal.close}
          onNext={modal.next}
          onPrev={modal.prev}
          onTicketChanged={applyTicketUpdate}
          onArchiveChange={(change) => setTickets((current) => mergeArchiveChange(current, change, 'active'))}
          onOpenTicket={openModal}
        />
      )}
      <StatusTransitionModals {...statusModals.modalProps} />
    </AppShell>
  );
}
