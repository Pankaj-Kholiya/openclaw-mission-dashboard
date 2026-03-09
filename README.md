# OpenClaw Mission Dashboard

A beautiful, zero-dependency local command center for OpenClaw AI agents.

![License](https://img.shields.io/github/license/Pankaj-Kholiya/openclaw-mission-dashboard)
![Last Commit](https://img.shields.io/github/last-commit/Pankaj-Kholiya/openclaw-mission-dashboard)
![Repo Size](https://img.shields.io/github/repo-size/Pankaj-Kholiya/openclaw-mission-dashboard)
![Stars](https://img.shields.io/github/stars/Pankaj-Kholiya/openclaw-mission-dashboard?style=social)

![Dashboard Full View](assets/screenshots/overview.png)

## 30-Second Quick Start

```bash
# 1) open project folder
cd dashboard

# 2) start local server
python -m http.server 8080

# 3) open dashboard
# http://localhost:8080/
```

If you use VS Code Live Server, open `index.html` with Live Server inside the `dashboard` folder.

## Table of Contents

- [Why This Exists](#why-this-exists)
- [Who This Is For](#who-this-is-for)
- [Feature Overview](#feature-overview)
- [Screenshots](#screenshots)
- [Project Structure](#project-structure)
- [Data Sources](#data-sources)
- [Configuration Notes](#configuration-notes)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Why This Exists

When OpenClaw runs with multiple agents, recurring jobs, and active feeds, operational visibility gets fragmented quickly.

Common questions become expensive to answer:

- Is the gateway healthy right now?
- Are tasks aging silently?
- Which agents are overloaded or stale?
- Is backlog risk increasing?
- Which dependencies are blocking delivery?

This dashboard gives one local, at-a-glance view so you can make decisions fast without stitching data from logs and scripts.

## Who This Is For

- Solo operators running OpenClaw daily
- Teams with multiple agents and sub-agents
- Automation-heavy workflows with frequent task churn
- Anyone who wants operational clarity without cloud tooling

## Feature Overview

| Feature | Why it matters |
| --- | --- |
| Fleet Health Ribbon | Immediate healthy/degraded/incident status with stale/offline counts |
| Manager Command Center (Agent M) | Focused orchestration view: routed, blocked, reassigned, latest action |
| SLA and Aging View | Detects queue buildup with 0-1d, 2-3d, 4d+ buckets and overdue counters |
| Agent Workload Balance | Per-agent load scoring with overloaded/underused hints |
| Trend Comparison Chips | KPI deltas vs yesterday and last 7 days |
| Incident Timeline Mode | Focused warnings/errors feed for faster debugging |
| Drill-Down Drawer | Full details/history/related items when clicking task, agent, or feed rows |
| Quick Actions in Drawer | Reassign, bump priority, mark done, add note |
| Heartbeat Heatmap | Freshness grid to spot reliability drift quickly |
| Queue Risk Predictor | Intake vs completion velocity with backlog-risk signal and ETA |
| Task Dependency View | Exposes blocker chains to reduce hidden bottlenecks |
| Daily Snapshot Export | One-click Markdown and CSV export for reporting |
| Theme Switcher | Light mode default + improved dark mode contrast |
| Mini Charts | Fast visual scanning with no third-party chart dependencies |

## Screenshots

Drop screenshots into `assets/screenshots/` with these names:

- `overview.png`
- `agents-workload.png`
- `tasks-drawer.png`
- `feed-incident-mode.png`
- `manager-risk.png`

### Full Dashboard
![Overview](assets/screenshots/overview.png)

### Agents and Workload
![Agents and Workload](assets/screenshots/agents-workload.png)

### Task Drawer and Quick Actions
![Task Drawer](assets/screenshots/tasks-drawer.png)

### Incident Timeline Mode
![Incident Mode](assets/screenshots/feed-incident-mode.png)

### Manager Command Center and Queue Risk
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

The dashboard reads from:

- `/dashboard/data/tasks.json`
- `/dashboard/data/agents.json`
- `/dashboard/data/feed.json`

## Configuration Notes

- Agent identity normalization merges `agent-m`, `Agent M`, and `agent-manager` into a single manager entity.
- Light mode is the default theme.
- Drawer quick actions persist to browser `localStorage`.
- Snapshot export is generated from the current in-browser state.

## Troubleshooting

- Blank UI when opening HTML directly:
  - Serve via HTTP (`python -m http.server 8080`), do not use `file://`.
- Data not loading:
  - Confirm `/dashboard/data/*.json` files exist and are valid JSON.
- Dark mode visibility looks faded:
  - Clear browser cache and localStorage once after CSS theme updates.
- Agent M appears duplicated:
  - Ensure normalization handles `agent-m`, `Agent M`, and `agent-manager` consistently.
- Export button does nothing:
  - Check browser download permissions/pop-up blocking.

## Roadmap

- [ ] Add search and pinning in task and feed lists
- [ ] Add keyboard shortcuts for drawer actions
- [ ] Add optional WebSocket mode for near real-time updates
- [ ] Add unit tests for normalization and KPI calculators
- [ ] Add CI for lint and JSON schema validation

## Contributing

1. Fork the repo.
2. Create a branch: `git checkout -b feature/your-change`.
3. Make changes and test locally with HTTP server.
4. Commit with clear messages.
5. Open a pull request with screenshots for UI changes.

## License

MIT is recommended. Add a `LICENSE` file if not already present.

---

Built for practical OpenClaw operations: fast visibility, lower friction, better decisions.


