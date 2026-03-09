# OpenClaw Mission Dashboard

A beautiful, zero-dependency local command center for OpenClaw AI agents.

![Dashboard Full View](assets/screenshots/overview.png)

## Why This Exists

When OpenClaw runs at scale (multiple agents, recurring jobs, many projects, and multiple communication channels), visibility gets fragmented quickly.

You usually need to answer questions like:

- Is the system healthy right now?
- Are agents active, stale, or offline?
- Where is workload concentrated?
- Is backlog risk rising?
- Which tasks are blocked by dependencies?
- Are we burning time/cost efficiently?

Without a dashboard, those answers are spread across logs, scripts, and mental context.

This dashboard provides one at-a-glance local view so you can make fast decisions without hunting for data.

## What You Get

## Core Panels

- Header and Live Snapshot
  - Last refresh, task totals, active agents, high-priority count
- Fleet Health Ribbon
  - Healthy / stale / offline counters with overall status
- KPI Cards
  - Task volume, running agents, execution coverage, feed velocity
- Trend Chips
  - Delta vs yesterday and last 7 days
- Mini Charts
  - Task status mix and 7-day feed activity
- Workflow Status Board
  - Queue by status with progress bars
- Project Distribution
  - Task concentration by project
- SLA and Aging
  - 0-1d / 2-3d / 4d+ buckets + overdue count
- Agent Workload Balance
  - Load scoring with overloaded/underused hints
- Manager Command Center (Agent M)
  - Routed tasks, blocked tasks, reassigned events, latest orchestration action
- Queue Risk Predictor
  - Backlog ETA, intake/completion ratio, risk level
- Heartbeat Heatmap
  - Agent freshness grid from now to 50 minutes ago
- Task Dependency View
  - Blocked chains and unresolved dependency signals
- Feed Timeline
  - Event stream with incident mode filtering
- Drill-Down Drawer
  - Task/agent/feed detail context, related records, history
- Drawer Quick Actions
  - Reassign, reprioritize, mark done, add note
- Daily Snapshot Export
  - One-click Markdown + CSV export from live dashboard state

## UX and Behavior

- Zero frontend dependencies (pure HTML/CSS/JS)
- Local-only operation
- Auto refresh every 10 seconds
- Animated theme switcher (light/dark)
- Live toast alerts for incidents and overdue changes
- Responsive layout for desktop/tablet/mobile

## Screenshots

Add screenshots to `assets/screenshots/` with these names:

- `overview.png`
- `agents-workload.png`
- `tasks-drawer.png`
- `feed-incident-mode.png`
- `manager-risk.png`

Then they render automatically here:

### Full Dashboard
![Overview](assets/screenshots/overview.png)

### Agents and Workload
![Agents and Workload](assets/screenshots/agents-workload.png)

### Task Drawer + Quick Actions
![Task Drawer](assets/screenshots/tasks-drawer.png)

### Feed + Incident Mode
![Feed](assets/screenshots/feed-incident-mode.png)

### Manager Center + Risk Predictor
![Manager and Risk](assets/screenshots/manager-risk.png)

## Project Structure

```text
/dashboard
  /assets
    /screenshots
  /data
    agents.json
    tasks.json
    feed.json
    trend_report.md
  index.html
  dashboard.js
  README.md
```

## Data Sources

Dashboard reads from:

- `/dashboard/data/tasks.json`
- `/dashboard/data/agents.json`
- `/dashboard/data/feed.json`

## Local Run

Use a local HTTP server (fetch calls require it).

### Option 1: Python

```bash
cd dashboard
python -m http.server 8080
```

Open:

```text
http://localhost:8080/
```

### Option 2: VS Code Live Server

- Open the `dashboard` folder in VS Code
- Right-click `index.html`
- Click Open with Live Server

## Configuration Notes

This dashboard is driven by JSON payloads. Update your `data/*.json` generation pipeline to control displayed values.

Important runtime assumptions:

- Agent IDs are normalized (for example: `agent-m`, `Agent M`, `agent-manager` -> `agent-manager`)
- Task edits from drawer quick actions are persisted in browser localStorage
- Snapshot export is generated from current in-browser state

## License

MIT is a good default for this type of project. Add a `LICENSE` file before public release.

---

Built for real OpenClaw operations: fast visibility, lower friction, better decisions.
