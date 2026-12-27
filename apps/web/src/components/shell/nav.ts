import { Blocks, Bot, FlaskConical, GitBranch, LayoutDashboard, Plug, Scale, Settings, ShieldAlert, Workflow } from "lucide-react";

export const NAV_GROUPS = [
  { label: "Monitor", items: [
    { href: "/", label: "Overview", icon: LayoutDashboard },
    { href: "/sources", label: "Data sources", icon: Plug },
    { href: "/pipelines", label: "Pipelines", icon: Workflow },
    { href: "/lineage", label: "Data map", icon: GitBranch },
  ] },
  { label: "Respond", items: [
    { href: "/incidents", label: "Incidents", icon: ShieldAlert },
    { href: "/investigator", label: "AI Investigator", icon: Bot },
    { href: "/governance", label: "AI Governance", icon: Scale },
    { href: "/chaos", label: "Chaos Lab", icon: FlaskConical },
  ] },
  { label: "Learn & configure", items: [
    { href: "/architecture", label: "How it works", icon: Blocks },
    { href: "/settings", label: "Settings", icon: Settings },
  ] },
];

export const NAV = NAV_GROUPS.flatMap((g) => g.items);
