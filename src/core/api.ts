export interface Target {
  id: string;
  name: string;
  skillsDir: string;
  detected: boolean;
  enabled: boolean;
  sharedSkillsNote?: string;
}

export interface CoreEngine {
  listTargets(): Promise<Target[]>;
  setTargetEnabled(targetId: string, enabled: boolean): Promise<Target>;
}
