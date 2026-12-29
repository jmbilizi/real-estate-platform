/**
 * The home-service categories (#1075). The ids are stable: the Services API reuses them later.
 * Lenders, title, insurance, attorneys, appraisers and inspectors are not here on purpose (RESPA
 * settlement-service disclosure). No question asks about the people who live in the home.
 */

export type QuestionKind = 'text' | 'date' | 'choice';

export interface BriefQuestion {
  id: string;
  label: string;
  kind: QuestionKind;
  /** Required for `choice`. */
  options?: readonly string[];
  placeholder?: string;
}

export interface ServiceCategory {
  id: string;
  label: string;
  /** One plain sentence for the category card. */
  summary: string;
  questions: readonly BriefQuestion[];
}

const YES_NO = ['Yes', 'No', 'Not sure'] as const;

export const SERVICE_CATEGORIES: readonly ServiceCategory[] = [
  {
    id: 'movers',
    label: 'Movers',
    summary: 'Local or long-distance moves.',
    questions: [
      { id: 'move-date', label: 'Move date', kind: 'date' },
      { id: 'move-to', label: 'Moving to (city or ZIP)', kind: 'text' },
      { id: 'floors', label: 'Floors to carry items up or down', kind: 'text' },
      { id: 'elevator', label: 'Is there an elevator?', kind: 'choice', options: YES_NO },
      { id: 'packing', label: 'Do you want packing help?', kind: 'choice', options: YES_NO },
    ],
  },
  {
    id: 'cleaning',
    label: 'Cleaning',
    summary: 'Regular, deep and move-out cleaning.',
    questions: [
      {
        id: 'kind',
        label: 'Type of cleaning',
        kind: 'choice',
        options: ['Regular', 'Deep clean', 'Move-in or move-out'],
      },
      { id: 'date', label: 'Preferred date', kind: 'date' },
      { id: 'rooms', label: 'Rooms that need the most work', kind: 'text' },
      { id: 'pets', label: 'Are there pets in the home?', kind: 'choice', options: YES_NO },
    ],
  },
  {
    id: 'handyman',
    label: 'Handyman',
    summary: 'Small repairs and odd jobs.',
    questions: [
      {
        id: 'tasks',
        label: 'Tasks to finish',
        kind: 'text',
        placeholder: 'For example: fix a door',
      },
      { id: 'date', label: 'Preferred date', kind: 'date' },
      { id: 'materials', label: 'Do you have the materials?', kind: 'choice', options: YES_NO },
      { id: 'access', label: 'How will the worker get in?', kind: 'text' },
    ],
  },
  {
    id: 'plumbing',
    label: 'Plumbing',
    summary: 'Leaks, drains, fixtures and water heaters.',
    questions: [
      { id: 'problem', label: 'What is the problem?', kind: 'text' },
      {
        id: 'where',
        label: 'Where in the home?',
        kind: 'text',
        placeholder: 'For example: kitchen',
      },
      {
        id: 'urgency',
        label: 'How soon do you need help?',
        kind: 'choice',
        options: ['Today', 'This week', 'No rush'],
      },
      { id: 'shutoff', label: 'Is the water shut off?', kind: 'choice', options: YES_NO },
    ],
  },
  {
    id: 'electrical',
    label: 'Electrical',
    summary: 'Outlets, lighting, panels and wiring.',
    questions: [
      { id: 'problem', label: 'What do you need done?', kind: 'text' },
      { id: 'where', label: 'Where in the home?', kind: 'text' },
      {
        id: 'urgency',
        label: 'How soon do you need help?',
        kind: 'choice',
        options: ['Today', 'This week', 'No rush'],
      },
      { id: 'panel', label: 'Do you know the panel size (amps)?', kind: 'text' },
    ],
  },
  {
    id: 'heating-cooling',
    label: 'Heating and cooling',
    summary: 'Furnaces, heat pumps and air conditioning.',
    questions: [
      {
        id: 'work',
        label: 'Type of work',
        kind: 'choice',
        options: ['Repair', 'Replace', 'Tune-up', 'New install'],
      },
      { id: 'system-years', label: 'How old is the system, if you know', kind: 'text' },
      { id: 'problem', label: 'What is the problem?', kind: 'text' },
      {
        id: 'urgency',
        label: 'How soon do you need help?',
        kind: 'choice',
        options: ['Today', 'This week', 'No rush'],
      },
    ],
  },
  {
    id: 'roofing',
    label: 'Roofing',
    summary: 'Repair, replacement and gutters.',
    questions: [
      {
        id: 'work',
        label: 'Type of work',
        kind: 'choice',
        options: ['Leak repair', 'Partial repair', 'Full replacement', 'Inspection'],
      },
      { id: 'material', label: 'Roof material, if you know it', kind: 'text' },
      { id: 'leak', label: 'Is water coming in now?', kind: 'choice', options: YES_NO },
      { id: 'stories', label: 'Number of stories', kind: 'text' },
    ],
  },
  {
    id: 'painting',
    label: 'Painting',
    summary: 'Interior and exterior painting.',
    questions: [
      {
        id: 'where',
        label: 'Interior or exterior',
        kind: 'choice',
        options: ['Interior', 'Exterior', 'Both'],
      },
      { id: 'rooms', label: 'Rooms or areas to paint', kind: 'text' },
      {
        id: 'paint',
        label: 'Who buys the paint?',
        kind: 'choice',
        options: ['Me', 'The painter', 'Not sure'],
      },
      { id: 'date', label: 'Preferred start date', kind: 'date' },
    ],
  },
  {
    id: 'landscaping',
    label: 'Landscaping',
    summary: 'Lawn care, planting and yard cleanup.',
    questions: [
      {
        id: 'work',
        label: 'Type of work',
        kind: 'choice',
        options: ['Lawn care', 'Planting', 'Tree or shrub trimming', 'Yard cleanup', 'Hardscape'],
      },
      {
        id: 'repeat',
        label: 'One time or repeat?',
        kind: 'choice',
        options: ['One time', 'Repeat'],
      },
      { id: 'date', label: 'Preferred date', kind: 'date' },
    ],
  },
  {
    id: 'general-contractor',
    label: 'General contractor',
    summary: 'Remodels, additions and larger projects.',
    questions: [
      { id: 'project', label: 'What is the project?', kind: 'text' },
      { id: 'rooms', label: 'Rooms or areas involved', kind: 'text' },
      { id: 'plans', label: 'Do you have plans or drawings?', kind: 'choice', options: YES_NO },
      {
        id: 'start',
        label: 'When do you want to start?',
        kind: 'choice',
        options: ['Within a month', 'Within 3 months', 'Later', 'Not sure'],
      },
      {
        id: 'permit',
        label: 'Do you know if a permit is needed?',
        kind: 'choice',
        options: YES_NO,
      },
    ],
  },
];

export function getCategory(id: string | null | undefined): ServiceCategory | null {
  return SERVICE_CATEGORIES.find((c) => c.id === id) ?? null;
}

export const NOTES_MAX = 1000;
