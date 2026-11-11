import { Blocks, Bot, FlaskConical, GitBranch, LayoutDashboard, Settings, ShieldAlert, Workflow } from "lucide-react";

export const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/pipelines", label: "Pipelines", icon: Workflow },
  { href: "/lineage", label: "Lineage Explorer", icon: GitBranch },
  { href: "/incidents", label: "Incidents", icon: ShieldAlert },
  { href: "/investigator", label: "AI Investigator", icon: Bot },
  { href: "/chaos", label: "Chaos Lab", icon: FlaskConical },
  { href: "/architecture", label: "Architecture", icon: Blocks },
  { href: "/settings", label: "Settings", icon: Settings },
];
