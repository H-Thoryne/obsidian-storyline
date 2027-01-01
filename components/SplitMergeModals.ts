 
import { Modal, Setting, Notice } from 'obsidian';
import type SceneCardsPlugin from '../main';
import { tokenizeWords, DEFAULT_STORYLINE_LOCALE } from '../utils/locale';
import { BUILTIN_STATUS_CONFIG, Scene, SceneStatus, getStatusOrder } from '../models/Scene';
import { applyStaticStyleClasses } from '../utils/staticStyles';
import { tr } from '../i18n';

// ────────────────────────────────────────────────────────
//  Split Scene Modal
// ────────────────────────────────────────────────────────

/**
 * Modal that lets the user place a split point in a scene's body text
 * and provide titles for the two resulting scenes.
 */
export class SplitSceneModal extends Modal {
    private plugin: SceneCardsPlugin;
    private scene: Scene;
    private onDone: () => void;

    private splitOffset = 0;
    private titleA: string;
    private titleB: string;
    private textAreaEl: HTMLTextAreaElement | null = null;
    private previewEl: HTMLElement | null = null;

    constructor(plugin: SceneCardsPlugin, scene: Scene, onDone: () => void) {
        super(plugin.app);
        this.plugin = plugin;
        this.scene = scene;
        this.onDone = onDone;
        this.titleA = scene.title || tr('Untitled');
        this.titleB = tr('{title} (part 2)', { title: scene.title || tr('Untitled') });
    }

    onOpen(): void {
        const { contentEl } = this;
        this.titleEl.setText(tr('Split scene'));
        contentEl.addClass('storyline-split-modal');

        const body = this.scene.body || '';
        if (!body.trim()) {
            contentEl.createEl('p', { text: tr('This scene has no body text to split.') });
            new Setting(contentEl).addButton(btn =>
                btn.setButtonText(tr('Close')).onClick(() => this.close())
            );
            return;
        }

        // Info
        contentEl.createEl('p', {
            text: tr('Click in the text below to place the split point. Everything above the marker becomes scene a, everything below becomes scene b.'),
            cls: 'setting-item-description',
        });

        // Titles
        new Setting(contentEl)
            .setName(tr('Scene a title'))
            .addText(text => {
                text.setValue(this.titleA);
                text.onChange(v => (this.titleA = v));
            });
        new Setting(contentEl)
            .setName(tr('Scene b title'))
            .addText(text => {
                text.setValue(this.titleB);
                text.onChange(v => (this.titleB = v));
            });

        // Text area for split placement
        const label = contentEl.createDiv({
            cls: 'setting-item-name',
            text: tr('Click to place split point:'),
        });
        applyStaticStyleClasses(label, [{ property: "margin-bottom", className: "sl-generated-style-margin-bottom-6px" }]);

        this.textAreaEl = contentEl.createEl('textarea', {
            cls: 'storyline-split-textarea',
        });
        this.textAreaEl.value = body;
        this.textAreaEl.readOnly = true;
        applyStaticStyleClasses(this.textAreaEl, [{ property: "width", className: "sl-generated-style-width-100" }, { property: "height", className: "sl-generated-style-height-250px" }, { property: "font-family", className: "sl-generated-style-font-family-var-font-monospace" }, { property: "font-size", className: "sl-generated-style-font-size-13px" }, { property: "resize", className: "sl-generated-style-resize-vertical" }]);

        // Default split at midpoint (nearest paragraph break)
        const mid = Math.floor(body.length / 2);
        const parBreak = body.indexOf('\n\n', mid);
        this.splitOffset = parBreak >= 0 ? parBreak : mid;

        this.textAreaEl.addEventListener('click', () => {
            if (this.textAreaEl) {
                this.splitOffset = this.textAreaEl.selectionStart;
                this.updatePreview(body);
            }
        });

        // Preview
        this.previewEl = contentEl.createDiv('storyline-split-preview');
        this.updatePreview(body);

        // Buttons
        new Setting(contentEl)
            .addButton(btn => {
                btn.setButtonText(tr('Split')).setCta().onClick(async () => {
                    if (this.splitOffset <= 0 || this.splitOffset >= body.length) {
                        new Notice(tr('Split point must be within the text'));
                        return;
                    }
                    try {
                        await this.plugin.sceneManager.splitScene(
                            this.scene.filePath,
                            this.splitOffset,
                            this.titleA.trim() || undefined,
                            this.titleB.trim() || undefined,
                        );
                        this.close();
                        this.onDone();
                    } catch (err) {
                        new Notice(tr('Split failed: {err}', { err: String(err) }));
                    }
                });
            })
            .addButton(btn => {
                btn.setButtonText(tr('Cancel')).onClick(() => this.close());
            });
    }

    private updatePreview(body: string): void {
        if (!this.previewEl) return;
        this.previewEl.empty();

        const partA = body.substring(0, this.splitOffset).trim();
        const partB = body.substring(this.splitOffset).trim();
        const splitLocale = this.plugin.sceneManager?.getEffectiveLocale(body) ?? DEFAULT_STORYLINE_LOCALE;
        const wordCountA = partA ? tokenizeWords(partA, splitLocale).length : 0;
        const wordCountB = partB ? tokenizeWords(partB, splitLocale).length : 0;

        this.previewEl.createDiv({
            text: tr('Scene A: ~{wordCountA} words  |  Scene B: ~{wordCountB} words', { wordCountA, wordCountB }),
            cls: 'setting-item-description',
        });

        // Highlight the cursor position in the textarea
        if (this.textAreaEl) {
            this.textAreaEl.setSelectionRange(this.splitOffset, this.splitOffset);
            this.textAreaEl.focus();
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

// ────────────────────────────────────────────────────────
//  Merge Scenes Modal
// ────────────────────────────────────────────────────────

/**
 * Modal that shows a preview of merging 2+ scenes, highlighting
 * metadata conflicts and letting the user confirm or adjust the title.
 */
export class MergeSceneModal extends Modal {
    private plugin: SceneCardsPlugin;
    private scenes: Scene[];
    private onDone: () => void;
    private mergedTitle: string;

    constructor(plugin: SceneCardsPlugin, scenes: Scene[], onDone: () => void) {
        super(plugin.app);
        this.plugin = plugin;
        this.scenes = scenes;
        this.onDone = onDone;
        this.mergedTitle = scenes[0]?.title || tr('Merged Scene');
    }

    onOpen(): void {
        const { contentEl } = this;
        this.titleEl.setText(tr('Merge scenes'));
        contentEl.addClass('storyline-merge-modal');

        if (this.scenes.length < 2) {
            contentEl.createEl('p', { text: tr('Select at least 2 scenes to merge.') });
            new Setting(contentEl).addButton(btn =>
                btn.setButtonText(tr('Close')).onClick(() => this.close())
            );
            return;
        }

        // List scenes being merged
        contentEl.createEl('p', {
            text: tr('Merging {count} scenes (in sequence order). The first scene\'s file will be kept.', { count: this.scenes.length }),
            cls: 'setting-item-description',
        });

        const list = contentEl.createEl('ol', { cls: 'storyline-merge-scene-list' });
        for (const s of this.scenes) {
            const li = list.createEl('li');
            li.createEl('strong', { text: s.title || tr('Untitled') });
            li.createSpan({ text: tr(' — {wordcount} words, status: {label}', { wordcount: s.wordcount ?? 0, label: tr(BUILTIN_STATUS_CONFIG[s.status as SceneStatus]?.label || String(s.status)) }) });
        }

        // Title
        new Setting(contentEl)
            .setName(tr('Merged scene title'))
            .addText(text => {
                text.setValue(this.mergedTitle);
                text.onChange(v => (this.mergedTitle = v));
            });

        // Metadata conflict preview
        const conflicts = this.detectConflicts();
        if (conflicts.length > 0) {
            const conflictSection = contentEl.createDiv('storyline-merge-conflicts');
            conflictSection.createEl('h4', { text: tr('Metadata differences (will be resolved automatically):') });
            const ul = conflictSection.createEl('ul');
            for (const c of conflicts) {
                ul.createEl('li', { text: c });
            }
        }

        // Combined word count
        const totalWords = this.scenes.reduce((sum, s) => sum + (s.wordcount ?? 0), 0);
        contentEl.createEl('p', {
            text: tr('Combined word count: ~{totalWords}', { totalWords: totalWords.toLocaleString() }),
            cls: 'setting-item-description',
        });

        // Buttons
        new Setting(contentEl)
            .addButton(btn => {
                btn.setButtonText(tr('Merge')).setCta().onClick(async () => {
                    try {
                        const paths = this.scenes.map(s => s.filePath);
                        await this.plugin.sceneManager.mergeScenes(paths, this.mergedTitle.trim() || undefined);
                        this.close();
                        this.onDone();
                    } catch (err) {
                        new Notice(tr('Merge failed: {err}', { err: String(err) }));
                    }
                });
            })
            .addButton(btn => {
                btn.setButtonText(tr('Cancel')).onClick(() => this.close());
            });
    }

    /**
     * Detect any metadata differences between the scenes being merged
     * and describe how they'll be resolved.
     */
    private detectConflicts(): string[] {
        const conflicts: string[] = [];
        const scenes = this.scenes;
        const primary = scenes[0];

        // POV
        const povs = [...new Set(scenes.map(s => s.pov).filter(Boolean))];
        if (povs.length > 1) {
            conflicts.push(`POV differs (${povs.join(', ')}) → keeping "${primary.pov}"`);
        }

        // Location
        const locs = [...new Set(scenes.map(s => s.location).filter(Boolean))];
        if (locs.length > 1) {
            conflicts.push(tr('Locations differ ({locs}) → combining as "{locs}"', { locs: locs.join(', ') }));
        }

        // Status
        const statuses = [...new Set(scenes.map(s => s.status).filter(Boolean))];
        if (statuses.length > 1) {
            const statusOrder = getStatusOrder();
            const lowest = statuses.reduce((lo, s) => {
                const iC = statusOrder.indexOf(s as SceneStatus);
                const iL = statusOrder.indexOf(lo as SceneStatus);
                return (iC === -1 ? 99 : iC) < (iL === -1 ? 99 : iL) ? s : lo;
            });
            conflicts.push(tr('Status differs ({statuses}) → using lowest: "{lowest}"', { statuses: statuses.map(status => tr(String(status))).join(', '), lowest: tr(String(lowest)) }));
        }

        // Act
        const acts = [...new Set(scenes.map(s => s.act).filter(a => a !== undefined))];
        if (acts.length > 1) {
            conflicts.push(tr('Acts differ ({acts}) → keeping Act {act}', { acts: acts.join(', '), act: primary.act }));
        }

        // Chapter
        const chapters = [...new Set(scenes.map(s => s.chapter).filter(c => c !== undefined))];
        if (chapters.length > 1) {
            conflicts.push(tr('Chapters differ ({chapters}) → keeping Chapter {chapter}', { chapters: chapters.join(', '), chapter: primary.chapter }));
        }

        return conflicts;
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
 
