// Native application menu. Rebuilt on every interface-language change so the menu bar never lags behind.
import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import type { Locale, MenuCommand } from '@shared/types';
import { LOCALES } from '@shared/types';
import { createTranslator, LOCALE_NAMES } from '@shared/i18n';

export interface MenuContext {
  locale: Locale;
  isDev: boolean;
  window: () => BrowserWindow | undefined;
  setLocale: (locale: Locale) => void;
}

export function buildMenu(ctx: MenuContext): Menu {
  const t = createTranslator(ctx.locale);
  const app = t('app.name');
  const send = (command: MenuCommand) => () => ctx.window()?.webContents.send('menu:command', command);
  const isMac = process.platform === 'darwin';

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app,
            submenu: [
              { role: 'about', label: t('menu.about', { app }) },
              { type: 'separator' },
              { label: t('menu.settings'), accelerator: 'CmdOrCtrl+,', click: send('open-settings') },
              { type: 'separator' },
              { role: 'hide', label: t('menu.hide', { app }) },
              { role: 'hideOthers', label: t('menu.hideOthers') },
              { role: 'unhide', label: t('menu.showAll') },
              { type: 'separator' },
              { role: 'quit', label: t('menu.quit', { app }) },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t('menu.file'),
      submenu: [
        ...(!isMac
          ? ([
              { label: t('menu.settings'), accelerator: 'CmdOrCtrl+,', click: send('open-settings') },
              { type: 'separator' },
            ] satisfies MenuItemConstructorOptions[])
          : []),
        { label: t('menu.quickOpen'), accelerator: 'CmdOrCtrl+P', click: send('quick-open') },
        { label: t('menu.save'), accelerator: 'CmdOrCtrl+S', click: send('save-file') },
        { type: 'separator' },
        { label: t('menu.closeTab'), accelerator: 'CmdOrCtrl+W', click: send('close-tab') },
        { role: 'close', label: t('menu.close'), accelerator: 'CmdOrCtrl+Shift+W' },
        ...(!isMac ? ([{ role: 'quit', label: t('menu.quit', { app }) }] satisfies MenuItemConstructorOptions[]) : []),
      ],
    },
    {
      label: t('menu.edit'),
      submenu: [
        { role: 'undo', label: t('menu.undo') },
        { role: 'redo', label: t('menu.redo') },
        { type: 'separator' },
        { role: 'cut', label: t('menu.cut') },
        { role: 'copy', label: t('menu.copy') },
        { role: 'paste', label: t('menu.paste') },
        { role: 'selectAll', label: t('menu.selectAll') },
        { type: 'separator' },
        { label: t('menu.inlineEdit'), accelerator: 'CmdOrCtrl+K', click: send('inline-edit') },
      ],
    },
    {
      label: t('menu.view'),
      submenu: [
        { label: t('menu.commandPalette'), accelerator: 'CmdOrCtrl+Shift+P', click: send('open-command-palette') },
        { type: 'separator' },
        { label: t('menu.toggleNavigator'), accelerator: 'CmdOrCtrl+B', click: send('toggle-navigator') },
        { label: t('menu.toggleInspector'), accelerator: 'CmdOrCtrl+Alt+B', click: send('toggle-inspector') },
        { label: t('menu.toggleTerminal'), accelerator: 'CmdOrCtrl+J', click: send('toggle-terminal') },
        { label: t('menu.focusChat'), accelerator: 'CmdOrCtrl+L', click: send('focus-composer') },
        { type: 'separator' },
        {
          label: t('menu.language'),
          submenu: LOCALES.map((locale) => ({
            label: LOCALE_NAMES[locale],
            type: 'radio' as const,
            checked: locale === ctx.locale,
            click: () => ctx.setLocale(locale),
          })),
        },
        ...(ctx.isDev
          ? ([
              { type: 'separator' },
              { role: 'reload', label: t('menu.reload') },
              { role: 'toggleDevTools', label: t('menu.devtools') },
            ] satisfies MenuItemConstructorOptions[])
          : []),
      ],
    },
    {
      label: t('menu.window'),
      role: 'window',
      submenu: [
        { role: 'minimize', label: t('menu.minimize') },
        { role: 'zoom', label: t('menu.zoom') },
        ...(isMac ? ([{ role: 'front', label: t('menu.front') }] satisfies MenuItemConstructorOptions[]) : []),
      ],
    },
    { label: t('menu.help'), role: 'help', submenu: [] },
  ];

  return Menu.buildFromTemplate(template);
}
