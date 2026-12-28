import type { SupportedLocale } from '@/lib/i18n/locales';

/** Short wording of the redesigned screens. Labels stay one or two words long. */
export type GameCopy = {
  wallet: string; apps: string; swap: string; vote: string;
  invited: string; tryApps: string;
  askWallet: string; haveWallet: string; firstTime: string;
  makeWallet: string; install: string; create: string; openLink: string; copyInstall: string;
  choose: string; pick: string;
  how: string; stepPick: string; stepEarn: string; stepBack: string;
  swapHint: string; swapGo: string;
  voteHint: string; voteGo: string;
  inviteToo: string; myMission: string; resume: string;
  homeTitle: string; doInvite: string; doMission: string; doGet: string;
};

export type GameCopyPack = Partial<Record<SupportedLocale, GameCopy>>;
