import React from 'react';
import {
  ArrowRight,
  Atom,
  Brain,
  CheckCircle2,
  Clock,
  Code2,
  Cpu,
  Database,
  Flame,
  Globe,
  Layers,
  Lightbulb,
  Lock,
  Rocket,
  Shield,
  Sparkles,
  TrendingUp,
  Zap,
  type LucideProps,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  atom: Atom,
  cpu: Cpu,
  zap: Zap,
  sparkles: Sparkles,
  globe: Globe,
  lock: Lock,
  'trending-up': TrendingUp,
  layers: Layers,
  brain: Brain,
  rocket: Rocket,
  clock: Clock,
  'check-circle': CheckCircle2,
  shield: Shield,
  code: Code2,
  database: Database,
  flame: Flame,
  'arrow-right': ArrowRight,
  lightbulb: Lightbulb,
};

interface IconBadgeProps {
  name?: string;
  size?: number;
  color: string;
  backgroundColor?: string;
  borderColor?: string;
  padding?: number;
  radius?: number;
}

export const IconBadge: React.FC<IconBadgeProps> = ({
  name,
  size = 36,
  color,
  backgroundColor,
  borderColor,
  padding = 16,
  radius = 20,
}) => {
  const Icon = (name && ICON_MAP[name]) || Sparkles;

  if (!backgroundColor) {
    return <Icon size={size} color={color} strokeWidth={2.2} />;
  }

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding,
        borderRadius: radius,
        backgroundColor,
        border: borderColor ? `1.5px solid ${borderColor}` : undefined,
        boxShadow: `0 12px 32px -8px ${color}40`,
      }}
    >
      <Icon size={size} color={color} strokeWidth={2.2} />
    </div>
  );
};
