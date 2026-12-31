import type { LucideIcon } from 'lucide-react';
import {
  Briefcase,
  Bug,
  Calculator,
  Camera,
  ClipboardList,
  Compass,
  Droplet,
  Hammer,
  Home,
  Landmark,
  Leaf,
  Scale,
  Search,
  Shield,
  Thermometer,
  Truck,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';

/** How this client draws an icon name of the API. The name is data. An unknown one gets `DEFAULT_ICON`. */
const ICONS: Record<string, LucideIcon> = {
  users: Users,
  landmark: Landmark,
  scale: Scale,
  search: Search,
  clipboard: ClipboardList,
  camera: Camera,
  hammer: Hammer,
  truck: Truck,
  tool: Wrench,
  wrench: Wrench,
  shield: Shield,
  calculator: Calculator,
  compass: Compass,
  thermometer: Thermometer,
  droplet: Droplet,
  zap: Zap,
  leaf: Leaf,
  bug: Bug,
  home: Home,
};
export const DEFAULT_ICON: LucideIcon = Briefcase;

export function iconFor(name: string): LucideIcon {
  return Object.hasOwn(ICONS, name) ? ICONS[name] : DEFAULT_ICON;
}

export default function ServiceCategoryIcon({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const Icon = iconFor(name);
  return <Icon className={className} aria-hidden="true" />;
}
