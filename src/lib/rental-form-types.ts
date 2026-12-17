import type { SafetyCheckKind } from './job-safety-check';

export type RentalFormKind = SafetyCheckKind | 'minimum_standards';
export type ExtraQuestion = { key: string; label: string; type: 'text' | 'notes' | 'select'; required: boolean; options: string[] };
export type RentalQuestion = {
  key: string; section: string; label: string; help: string;
  options: { value: string; label: string }[];
  notes?: boolean;
  extras: ExtraQuestion[];
};
export type RentalMaster = { kind: RentalFormKind; version: number; questions: RentalQuestion[] };
