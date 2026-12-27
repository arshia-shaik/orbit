import { Blocks, Bot, FlaskConical, GitBranch, LayoutDashboard, Scale, Settings, ShieldAlert, Workflow } from "lucide-react";

export const NAV_GROUPS = [
  { label: "Observe", items: [
    { href: "/", label: "Overview", icon: LayoutDashboard },
    { href: "/pipelines", label: "Pipelines", icon: Workflow },
    { href: "/lineage", label: "Lineage Explorer", icon: GitBranch },
  ] },
  { label: "Respond", items: [
    { href: "/incidents", label: "Incidents", icon: ShieldAlert },
    { href: "/investigator", label: "AI Investigator", icon: Bot },
    { href: "/governance", label: "AI Governance", icon: Scale },
    { href: "/chaos", label: "Chaos Lab", icon: FlaskConical },
  ] },
  { label: "Platform", items: [
    { href: "/architecture", label: "Architecture", icon: Blocks },
    { href: "/settings", label: "Settings", icon: Settings },
  ] },
];

export const NAV = NAV_GROUPS.flatMap((g) => g.items);
