import { Component, computed, input, model, signal } from '@angular/core';
import { EventAudiences } from '../../../core/leaves/leave-planning-api.service';
import {
  ancestorsOf,
  AUDIENCE_KIND_LABELS,
  AudienceNode,
  buildAudienceTree,
  coveredPeople,
  flatten,
  nodeState,
  NodeState,
  toggleNode,
} from './audience-tree';

interface TreeRow {
  node: AudienceNode;
  depth: number;
  expanded: boolean;
  state: NodeState;
}

/**
 * Choix hiérarchique du public d'un événement : entreprises > branches > départements > équipes >
 * personnes.
 * On coche à n'importe quel niveau (tout ce qui est dessous est inclus) et on peut mêler des
 * éléments de groupes différents.
 */
@Component({
  selector: 'app-audience-tree',
  templateUrl: './audience-tree.component.html',
  styleUrl: './audience-tree.component.scss',
})
export class AudienceTreeComponent {
  readonly lists = input<EventAudiences | null>(null);
  /** Identifiants choisis (branches, départements, équipes, employés mêlés). */
  readonly selected = model<string[]>([]);

  readonly search = signal('');
  readonly expanded = signal<Set<string>>(new Set());
  readonly kindLabels = AUDIENCE_KIND_LABELS;

  readonly roots = computed(() => {
    const lists = this.lists();
    return lists ? buildAudienceTree(lists) : [];
  });
  private readonly ancestors = computed(() => ancestorsOf(this.roots()));
  private readonly byId = computed(() => new Map(flatten(this.roots()).map((node) => [node.id, node])));
  /** Niveaux proposés au-dessus des départements, pour l'aide : « entreprise, branche, ». */
  readonly upperLevels = computed(() => {
    const lists = this.lists();
    return [
      lists?.companies?.length ? 'entreprise, ' : '',
      lists?.branches.length ? 'branche, ' : '',
    ].join('');
  });

  /** Lignes visibles : nœuds dépliés, ou chemins vers les résultats de la recherche. */
  readonly rows = computed<TreeRow[]>(() => {
    const query = this.search().trim().toLowerCase();
    const expanded = this.expanded();
    const selected = new Set(this.selected());
    const ancestors = this.ancestors();
    const matches = (node: AudienceNode): boolean =>
      `${node.name} ${node.detail ?? ''}`.toLowerCase().includes(query) || node.children.some(matches);
    const rows: TreeRow[] = [];
    const walk = (nodes: AudienceNode[], depth: number) => {
      for (const node of nodes) {
        if (query && !matches(node)) continue;
        const open = query ? node.children.some(matches) : expanded.has(node.id);
        rows.push({ node, depth, expanded: open, state: nodeState(node, selected, ancestors) });
        if (open) walk(node.children, depth + 1);
      }
    };
    walk(this.roots(), 0);
    return rows;
  });

  readonly chosen = computed(() =>
    this.selected()
      .map((id) => this.byId().get(id))
      .filter((node): node is AudienceNode => !!node),
  );
  readonly people = computed(() => coveredPeople(this.roots(), new Set(this.selected())));

  toggleOpen(node: AudienceNode): void {
    const next = new Set(this.expanded());
    if (next.has(node.id)) next.delete(node.id);
    else next.add(node.id);
    this.expanded.set(next);
  }

  toggle(node: AudienceNode): void {
    this.selected.set(toggleNode(node, this.selected(), this.ancestors()));
  }

  remove(node: AudienceNode): void {
    this.selected.set(this.selected().filter((id) => id !== node.id));
  }

  clear(): void {
    this.selected.set([]);
  }

  expandAll(): void {
    this.expanded.set(new Set(flatten(this.roots()).filter((node) => node.children.length).map((node) => node.id)));
  }

  collapseAll(): void {
    this.expanded.set(new Set());
  }

  indent(depth: number): string {
    return `${0.4 + depth * 1.3}rem`;
  }

  stateTitle(row: TreeRow): string {
    if (row.state === 'covered') return 'Déjà inclus par le niveau au-dessus';
    if (row.node.kind === 'GROUP') return `${row.node.caption ?? ''} — cochez pour choisir chacune de ces personnes`;
    return '';
  }
}
