export type SkinId = 'paper' | 'studio' | 'editorial';

export const DEFAULT_SKIN_ID: SkinId = 'paper';
export const SKIN_STORAGE_KEY = 'linery-skin';
export const SKIN_SETTING_KEY = 'pref.skin';

export interface SkinPreviewPalette {
  shell: string;
  sidebar: string;
  canvas: string;
  ink: string;
  inkMuted: string;
  accent: string;
  activeBg: string;
  activeInk: string;
  border: string;
}

export interface SkinDefinition {
  id: SkinId;
  name: string;
  tagline: string;
  insetCanvas: boolean;
  sharpCorners: boolean;
  doubleRule: boolean;
  preview: {
    light: SkinPreviewPalette;
    dark: SkinPreviewPalette;
  };
}

export const SKIN_DEFINITIONS: readonly SkinDefinition[] = [
  {
    id: 'paper',
    name: '纸墨人文',
    tagline: '暖宣纸与深松烟，温润微立体质感',
    insetCanvas: false,
    sharpCorners: false,
    doubleRule: false,
    preview: {
      light: {
        shell: '#F3EFE8',
        sidebar: '#F3EFE8',
        canvas: '#FAF8F4',
        ink: '#23211E',
        inkMuted: '#9A9389',
        accent: '#9C4A3B',
        activeBg: '#E4DDD1',
        activeInk: '#23211E',
        border: 'rgba(35, 33, 30, 0.12)',
      },
      dark: {
        shell: '#141311',
        sidebar: '#141311',
        canvas: '#191816',
        ink: '#E7E2D8',
        inkMuted: '#6E685F',
        accent: '#D88A7A',
        activeBg: '#332F2B',
        activeInk: '#E7E2D8',
        border: 'rgba(231, 226, 216, 0.14)',
      },
    },
  },
  {
    id: 'studio',
    name: '现代效率',
    tagline: '冷银画板与冷钢青强调，克制精密质感',
    insetCanvas: true,
    sharpCorners: false,
    doubleRule: false,
    preview: {
      light: {
        shell: '#EEF1F5',
        sidebar: '#EEF1F5',
        canvas: '#F9FAFC',
        ink: '#1F252E',
        inkMuted: '#7C8694',
        accent: '#256478',
        activeBg: '#FFFFFF',
        activeInk: '#1F252E',
        border: 'rgba(31, 37, 46, 0.14)',
      },
      dark: {
        shell: '#0E1116',
        sidebar: '#0E1116',
        canvas: '#151921',
        ink: '#E2E7EF',
        inkMuted: '#636E7E',
        accent: '#71B2C6',
        activeBg: '#232934',
        activeInk: '#E2E7EF',
        border: 'rgba(226, 231, 239, 0.14)',
      },
    },
  },
  {
    id: 'editorial',
    name: '报刊原稿',
    tagline: '普鲁士深蓝与直角硬线，印刷版面秩序',
    insetCanvas: false,
    sharpCorners: true,
    doubleRule: true,
    preview: {
      light: {
        shell: '#F3F2EE',
        sidebar: '#F3F2EE',
        canvas: '#FDFCF9',
        ink: '#14171C',
        inkMuted: '#858A94',
        accent: '#1D3E6E',
        activeBg: '#14171C',
        activeInk: '#FDFCF9',
        border: 'rgba(20, 23, 28, 0.24)',
      },
      dark: {
        shell: '#0F1115',
        sidebar: '#0F1115',
        canvas: '#14161B',
        ink: '#ECECE7',
        inkMuted: '#69707D',
        accent: '#82ADE0',
        activeBg: '#ECECE7',
        activeInk: '#14161B',
        border: 'rgba(236, 236, 231, 0.24)',
      },
    },
  },
] as const;

export function isSkinId(value: unknown): value is SkinId {
  return value === 'paper' || value === 'studio' || value === 'editorial';
}

export function getSkinDefinition(id: SkinId): SkinDefinition {
  return SKIN_DEFINITIONS.find((skin) => skin.id === id) ?? SKIN_DEFINITIONS[0];
}
