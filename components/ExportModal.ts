 
import { Modal, Setting, Notice, DropdownComponent, ToggleComponent } from 'obsidian';
import { ExportService, ExportFormat, ExportRange, ExportScope } from '../services/ExportService';
import { CodexExportService, type CodexExportSelection } from '../services/CodexExportService';
import type SceneCardsPlugin from '../main';
import { runAsyncCallback } from '../utils/asyncCallback';
import { tr } from '../i18n';

type ExportContent = ExportScope | 'scenes' | 'chapters' | 'codex';

/**
 * Modal that lets the user pick format (MD / JSON / HTML) and scope
 * (manuscript / outline), then triggers the export.
 */
export class ExportModal extends Modal {
    private plugin: SceneCardsPlugin;
    private exportService: ExportService;
    private codexExportService: CodexExportService;

    private format: ExportFormat = 'md';
    private exportScope: ExportScope = 'manuscript';
    private exportContent: ExportContent = 'manuscript';
    private exportRangeText = '';

    // Per-export options (issues #85 / #87)
    private includeSceneTitles = true;
    private numberScenesOnExport = false;
    private includeCorkboardNotes = false;
    private includeInactiveScenes = false;
    private includeArcPoints = true;
    private sceneSeparatorType: 'blank' | 'asterisks' | 'custom' = 'blank';
    private sceneSeparatorCustom = '';

    constructor(plugin: SceneCardsPlugin) {
        super(plugin.app);
        this.plugin = plugin;
        this.exportService = new ExportService(plugin.app, plugin.sceneManager, plugin.characterManager, plugin.locationManager);
        this.codexExportService = new CodexExportService(plugin);
        const manualIndentWidths = plugin.getManualIndentWidths();
        this.exportService.setManualIndentWidths(manualIndentWidths.paragraph, manualIndentWidths.inline);
        this.sceneSeparatorType = plugin.settings.exportSceneSeparatorType || 'blank';
        this.sceneSeparatorCustom = plugin.settings.exportSceneSeparatorCustom || '';
        // Pass DOCX settings to the export service
        if (plugin.settings.docxSettings) {
            this.exportService.setDocxSettings({
                ...plugin.settings.docxSettings,
                manualFirstLineIndentWidth: manualIndentWidths.paragraph,
                inlineIndentWidth: manualIndentWidths.inline,
            });
        }
        // Pass PDF settings to the export service
        if (plugin.settings.pdfSettings) {
            this.exportService.setPdfSettings(plugin.settings.pdfSettings);
        }
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('storyline-export-modal');
        this.modalEl.addClass('mod-storyline-export');

        contentEl.createEl('h2', { text: tr('Export project') });

        const project = this.plugin.sceneManager.activeProject;
        if (!project) {
            contentEl.createEl('p', { text: tr('No active project. Open a project first.') });
            return;
        }

        contentEl.createEl('p', {
            text: tr('Project: {title}', { title: project.title }),
            cls: 'storyline-export-project-name',
        });
        const codexCategories = this.codexExportService.getCategoryOptions();
        const codexSelection: CodexExportSelection = {
            characters: true,
            worlds: true,
            locations: true,
            codex: codexCategories.map(category => category.id),
        };

        // Scope selection
        let scopeDropdown: DropdownComponent | undefined;
        let formatDropdown: DropdownComponent | undefined;
        let zipOption: HTMLOptionElement | null = null;
        let renderManuscriptOptions: () => void = () => {};
        new Setting(contentEl)
            .setName(tr('Content'))
            .setDesc(tr('What to include in the export'))
            .addDropdown(dd => {
                scopeDropdown = dd;
                dd.addOption('manuscript', tr('Manuscript (scene text in order)'));
                dd.addOption('chapters', tr('Chapters'));
                dd.addOption('scenes', tr('Scenes'));
                dd.addOption('outline', tr('Outline (metadata, stats, table)'));
                dd.addOption('codex', tr('Codex'));
                dd.setValue(this.exportContent);
                dd.onChange(v => {
                    this.exportContent = v as ExportContent;
                    const isCodex = v === 'codex';
                    if (formatDropdown && zipOption) {
                        if (isCodex) {
                            zipOption.hidden = false;
                            formatDropdown.setValue('codex-zip');
                            formatDropdown.setDisabled(true);
                        } else {
                            formatDropdown.setDisabled(false);
                            zipOption.hidden = true;
                            formatDropdown.setValue(this.format);
                        }
                    }
                    if (v === 'scenes' || v === 'chapters') {
                        this.exportScope = 'manuscript';
                    } else if (!isCodex) {
                        this.exportScope = v as ExportScope;
                    }
                    renderManuscriptOptions();
                });
            });

        // Format selection
        new Setting(contentEl)
            .setName(tr('Format'))
            .addDropdown(dd => {
                formatDropdown = dd;
                dd.addOption('md', tr('Markdown (.md)'));
                dd.addOption('docx', tr('Word (.docx)'));
                dd.addOption('pdf', tr('PDF (.PDF)'));
                dd.addOption('html', tr('HTML (.HTML)'));
                dd.addOption('csv', tr('CSV (.CSV)'));
                dd.addOption('json', tr('JSON (.JSON)'));
                dd.addOption('codex-zip', tr('Zip archive (.zip)'));
                zipOption = dd.selectEl.querySelector('option[value="codex-zip"]');
                if (zipOption) zipOption.hidden = true;
                dd.setValue(this.format);
                dd.onChange(v => {
                    if (this.exportContent === 'codex') return;
                    this.format = v as ExportFormat;
                    renderManuscriptOptions();
                    // Auto-switch to Manuscript when DOCX or PDF is selected
                    if ((v === 'docx' || v === 'pdf') && this.exportContent === 'outline') {
                        this.exportContent = 'manuscript';
                        this.exportScope = 'manuscript';
                        scopeDropdown?.setValue('manuscript');
                        renderManuscriptOptions();
                    }
                });
            });

        // Actions
        const actions = contentEl.createDiv({ cls: 'storyline-export-actions' });

        // Export options. Scene titles / numbering / corkboard notes are manuscript-only.
        // Issues #85 and #87.
        const manuscriptOptions = contentEl.createDiv({ cls: 'storyline-export-options' });

        renderManuscriptOptions = () => {
            manuscriptOptions.empty();

            if (this.exportContent === 'codex') {
                new Setting(manuscriptOptions)
                    .setName(tr('Characters'))
                    .addToggle(toggle => toggle.setValue(codexSelection.characters).onChange(value => { codexSelection.characters = value; }));
                new Setting(manuscriptOptions)
                    .setName(tr('Worlds'))
                    .addToggle(toggle => toggle.setValue(codexSelection.worlds).onChange(value => { codexSelection.worlds = value; }));
                new Setting(manuscriptOptions)
                    .setName(tr('Locations'))
                    .addToggle(toggle => toggle.setValue(codexSelection.locations).onChange(value => { codexSelection.locations = value; }));
                if (codexCategories.length) manuscriptOptions.createEl('h3', { text: tr('Codex categories') });
                for (const category of codexCategories) {
                    new Setting(manuscriptOptions)
                        .setName(tr(category.label))
                        .addToggle(toggle => toggle.setValue(codexSelection.codex.includes(category.id)).onChange(value => {
                            codexSelection.codex = value
                                ? Array.from(new Set([...codexSelection.codex, category.id]))
                                : codexSelection.codex.filter(id => id !== category.id);
                        }));
                }
                return;
            }

            if (this.exportContent === 'scenes' || this.exportContent === 'chapters') {
                new Setting(manuscriptOptions)
                    .setName(this.exportContent === 'scenes' ? tr('Scenes to export') : tr('Chapters to export'))
                    .setDesc(tr('Enter single values or inclusive ranges, separated by commas.'))
                    .addText(text => text
                        .setPlaceholder('1-5, 8, 9, 11, 13-18')
                        .setValue(this.exportRangeText)
                        .onChange(v => { this.exportRangeText = v; }));
            }

            new Setting(manuscriptOptions)
                .setName(tr('Include inactive scenes'))
                .setDesc(tr('Include parked scenes marked inactive. Off by default.'))
                .addToggle(t => {
                    t.setValue(this.includeInactiveScenes);
                    t.onChange(v => { this.includeInactiveScenes = v; });
                });

            new Setting(manuscriptOptions)
                .setName(tr('Include arc points'))
                .setDesc(tr('Include planning scenes marked as arc points. On by default.'))
                .addToggle(t => {
                    t.setValue(this.includeArcPoints);
                    t.onChange(v => { this.includeArcPoints = v; });
                });

            if (this.exportScope !== 'manuscript') return;

            let titlesToggle: ToggleComponent | undefined;
            let numberToggle: ToggleComponent | undefined;

            new Setting(manuscriptOptions)
                .setName(tr('Include scene titles'))
                .setDesc(tr('Show "#### scene title" before each scene. Disable for a clean reader copy.'))
                .addToggle(t => {
                    titlesToggle = t;
                    t.setValue(this.includeSceneTitles && !this.numberScenesOnExport);
                    t.onChange(v => {
                        this.includeSceneTitles = v;
                        if (v) {
                            this.numberScenesOnExport = false;
                            numberToggle?.setValue(false);
                        }
                    });
                });

            new Setting(manuscriptOptions)
                .setName(tr('Number scenes (1, 2, 3…)'))
                .setDesc(tr('Replace scene titles with sequential numbers in the export.'))
                .addToggle(t => {
                    numberToggle = t;
                    t.setValue(this.numberScenesOnExport);
                    t.onChange(v => {
                        this.numberScenesOnExport = v;
                        if (v) {
                            this.includeSceneTitles = false;
                            titlesToggle?.setValue(false);
                        }
                    });
                });

            new Setting(manuscriptOptions)
                .setName(tr('Include corkboard notes'))
                .setDesc(tr('Include sticky / brainstorm notes from the corkboard. Off by default.'))
                .addToggle(t => {
                    t.setValue(this.includeCorkboardNotes);
                    t.onChange(v => { this.includeCorkboardNotes = v; });
                });

            new Setting(manuscriptOptions)
                .setName(tr('Scene separator'))
                .setDesc(tr('Separator used between scenes in manuscript exports.'))
                .addDropdown(dd => dd
                    .addOptions({
                        'blank': tr('Blank Line'),
                        'asterisks': '* * *',
                        'custom': tr('Custom Separator'),
                    })
                    .setValue(this.sceneSeparatorType)
                    .onChange(async (v) => {
                        this.sceneSeparatorType = v as 'blank' | 'asterisks' | 'custom';
                        this.plugin.settings.exportSceneSeparatorType = this.sceneSeparatorType;
                        await this.plugin.saveSettings();
                        renderManuscriptOptions();
                    }));

            if (this.sceneSeparatorType === 'custom') {
                new Setting(manuscriptOptions)
                    .setName(tr('Custom separator'))
                    .setDesc(tr('Enter any UTF-8 character or text to use as a scene separator.'))
                    .addText(text => text
                        .setPlaceholder('E.g. ~ ~ ~')
                        .setValue(this.sceneSeparatorCustom)
                        .onChange(async (v) => {
                            this.sceneSeparatorCustom = v;
                            this.plugin.settings.exportSceneSeparatorCustom = v;
                            await this.plugin.saveSettings();
                        }));
            }

        };
        renderManuscriptOptions();

        const exportBtn = actions.createEl('button', { text: tr('Export'), cls: 'mod-cta' });
        exportBtn.setAttr('type', 'button');
        exportBtn.addEventListener('click', () => runAsyncCallback(async () => {
            const exportRange = this.exportContent !== 'codex' && (this.exportContent === 'scenes' || this.exportContent === 'chapters')
                ? this.parseExportRange(this.exportRangeText)
                : undefined;
            if (this.exportContent !== 'codex' && (this.exportContent === 'scenes' || this.exportContent === 'chapters') && !exportRange) {
                const valueLabel = this.exportContent === 'scenes' ? tr('scene') : tr('chapter');
                new Notice(tr('Enter {valueLabel} numbers like 1-4, 6, 8.', { valueLabel }));
                return;
            }
            if (this.exportContent === 'codex' && !codexSelection.characters && !codexSelection.worlds && !codexSelection.locations && codexSelection.codex.length === 0) {
                new Notice(tr('Select at least one Codex group to export.'));
                return;
            }
            exportBtn.disabled = true;
            exportBtn.textContent = tr('Exporting…');
            try {
                if (this.exportContent === 'codex') {
                    await this.codexExportService.export(codexSelection);
                } else {
                    this.exportService.setExportOptions({
                        includeSceneTitles: this.includeSceneTitles,
                        numberScenesOnExport: this.numberScenesOnExport,
                        includeCorkboardNotes: this.includeCorkboardNotes,
                        includeInactiveScenes: this.includeInactiveScenes,
                        includeArcPoints: this.includeArcPoints,
                    });
                    this.exportService.setSeparatorSettings(
                        this.sceneSeparatorType,
                        this.sceneSeparatorCustom
                    );
                    this.exportService.setExportRange(exportRange ?? undefined);
                    await this.exportService.export(this.format, this.exportScope);
                }
                this.close();
            } catch (err) {
                new Notice(tr('Export failed: {err}', { err: String(err) }));
                exportBtn.disabled = false;
                exportBtn.textContent = tr('Export');
            }
        }));

        const cancelBtn = actions.createEl('button', { text: tr('Cancel') });
        cancelBtn.setAttr('type', 'button');
        cancelBtn.addEventListener('click', () => this.close());
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private parseExportRange(input: string): ExportRange | null {
        const parts = input.split(',').map(part => part.trim());
        if (!input.trim() || parts.some(part => part.length === 0)) return null;

        const sequenceRanges: Array<{ start: number; end: number }> = [];
        for (const part of parts) {
            const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
            if (!match) return null;

            const first = Number(match[1]);
            const second = match[2] === undefined ? first : Number(match[2]);
            if (!Number.isSafeInteger(first) || !Number.isSafeInteger(second) || first < 1 || second < 1) {
                return null;
            }

            sequenceRanges.push({
                start: Math.min(first, second),
                end: Math.max(first, second),
            });
        }

        return {
            field: this.exportContent === 'scenes' ? 'sequence' : 'chapter',
            sequenceRanges,
        };
    }
}
 
