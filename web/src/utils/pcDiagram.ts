import type { PcWorkflowStep } from '@/utils/pcWorkflowApi';
import { loopAmount } from '@/utils/pcSteps';

export interface DiagramNode {
  id: string;
  kind: 'start' | 'step' | 'ask' | 'yes' | 'empty' | 'end';
  /** Bước mà ô này thuộc về, bấm vào là sửa bước đó */
  step?: PcWorkflowStep;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DiagramEdge {
  id: string;
  d: string;
  tone: 'line' | 'yes' | 'back';
}
export interface DiagramLabel {
  id: string;
  x: number;
  y: number;
  text: string;
  tone: 'line' | 'yes' | 'back';
}
export interface DiagramLoop {
  id: string;
  step: PcWorkflowStep;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Diagram {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  labels: DiagramLabel[];
  loops: DiagramLoop[];
  width: number;
  height: number;
}

/** Đường đi ra khỏi một ô, chờ nối vào ô kế tiếp */
interface Exit {
  x: number;
  y: number;
  tone: 'line' | 'yes';
  /** Đi vòng bên phải tới cột này rồi mới xuống */
  via?: number;
  /** Ô bên trái cùng hàng, nối thẳng ngang */
  from?: DiagramNode;
}

const H = 64;
const GAP_X = 80;
const GAP_Y = 56;
const ASK_H = 92;
const PAD = 48;

const nestOf = (list: PcWorkflowStep[]): number =>
  Math.max(0, ...list.map((s) => (s.type === 'loop' ? 1 + nestOf(s.steps || []) : 0)));

/** Xếp các bước thành ô và đường nối. `cols` là số ô mỗi hàng. */
export function layoutScript(steps: PcWorkflowStep[], cols: number): Diagram {
  const W = cols === 1 ? 250 : 200;
  const nest = nestOf(steps);
  const left = 24 + PAD * nest;
  const innerW = cols * W + (cols - 1) * GAP_X;
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const labels: DiagramLabel[] = [];
  const loops: DiagramLoop[] = [];
  let y = 24;
  let col = 0;
  /** Vạch ngang gom các đường trước khi đi xuống, đặt phía trên khung vòng lặp */
  let busY: number | null = null;
  let exits: Exit[] = [];

  const edge = (d: string, tone: DiagramEdge['tone']): void => {
    edges.push({ id: `e${edges.length}`, d, tone });
  };
  const label = (x: number, ly: number, text: string, tone: DiagramLabel['tone']): void => {
    labels.push({ id: `l${labels.length}`, x, y: ly, text, tone });
  };
  const colX = (c: number): number => left + c * (W + GAP_X);
  const newRow = (gap = GAP_Y): void => {
    y += H + gap;
    col = 0;
  };

  function connect(n: DiagramNode): void {
    const top = n.x + n.w / 2;
    const bus = busY ?? n.y - GAP_Y / 2;
    for (const e of exits) {
      if (e.from && e.from.y === n.y && busY === null) {
        edge(`M${e.from.x + e.from.w} ${n.y + n.h / 2}H${n.x - 2}`, e.tone);
      } else if (e.via !== undefined) {
        edge(
          busY === null
            ? `M${e.x} ${e.y}H${e.via}V${n.y + n.h / 2}H${n.x + n.w + 2}`
            : `M${e.x} ${e.y}H${e.via}V${bus}H${top}V${n.y - 2}`,
          e.tone
        );
      } else {
        const fromY = e.from ? e.from.y + e.from.h : e.y;
        edge(
          e.x === top ? `M${e.x} ${fromY}V${n.y - 2}` : `M${e.x} ${fromY}V${bus}H${top}V${n.y - 2}`,
          e.tone
        );
      }
    }
    exits = [];
    busY = null;
  }

  function place(kind: DiagramNode['kind'], id: string, step?: PcWorkflowStep): DiagramNode {
    if (col >= cols) newRow();
    const n: DiagramNode = { id, kind, step, x: colX(col), y, w: W, h: H };
    connect(n);
    nodes.push(n);
    exits = [{ x: n.x + W / 2, y: n.y + H, tone: 'line', from: n }];
    col += 1;
    return n;
  }

  /** Bước tìm bài có hai ngả: có từ khóa thì lưu và báo, không thì đi tiếp */
  function placeAsk(from: DiagramNode, step: PcWorkflowStep): void {
    const c = col - 1;
    y += H + GAP_Y - 12;
    const ask: DiagramNode = {
      id: `${step.id}:ask`,
      kind: 'ask',
      step,
      x: from.x - 8,
      y,
      w: W + 16,
      h: ASK_H,
    };
    nodes.push(ask);
    const midX = from.x + W / 2;
    edge(`M${midX} ${from.y + H}V${ask.y - 2}`, 'line');
    const midY = ask.y + ASK_H / 2;
    if (cols === 1) {
      y += ASK_H + GAP_Y - 12;
      const yes: DiagramNode = {
        id: `${step.id}:yes`,
        kind: 'yes',
        step,
        x: from.x,
        y,
        w: W,
        h: H,
      };
      nodes.push(yes);
      edge(`M${midX} ${ask.y + ASK_H}V${yes.y - 2}`, 'yes');
      label(midX + 16, ask.y + ASK_H + 26, 'Có', 'yes');
      label(ask.x + ask.w - 6, midY - 12, 'Không', 'line');
      exits = [
        { x: midX, y: yes.y + H, tone: 'yes' },
        { x: ask.x + ask.w, y: midY, tone: 'line', via: from.x + W + 26 },
      ];
      newRow();
      return;
    }
    const toLeft = c > 0;
    const yes: DiagramNode = {
      id: `${step.id}:yes`,
      kind: 'yes',
      step,
      x: colX(toLeft ? c - 1 : c + 1),
      y: midY - H / 2,
      w: W,
      h: H,
    };
    nodes.push(yes);
    edge(
      toLeft ? `M${ask.x} ${midY}H${yes.x + W + 2}` : `M${ask.x + ask.w} ${midY}H${yes.x - 2}`,
      'yes'
    );
    label(toLeft ? ask.x - 40 : ask.x + ask.w + 16, midY - 12, 'Có', 'yes');
    label(midX + 14, ask.y + ASK_H + 20, 'Không', 'line');
    exits = [
      { x: yes.x + W / 2, y: yes.y + H, tone: 'yes' },
      { x: midX, y: ask.y + ASK_H, tone: 'line' },
    ];
    y += ASK_H - H;
    newRow(GAP_Y + 8);
  }

  function walk(list: PcWorkflowStep[], depth: number): void {
    for (const step of list) {
      if (step.type === 'loop') placeLoop(step, depth);
      else {
        const n = place('step', step.id, step);
        if (step.type === 'scan_keywords') placeAsk(n, step);
      }
    }
  }

  function placeLoop(step: PcWorkflowStep, depth: number): void {
    if (col > 0) newRow();
    const pad = PAD * (nest - depth);
    const box: DiagramLoop = { id: step.id, step, x: left - pad, y, w: innerW + pad * 2, h: 0 };
    loops.push(box);
    if (busY === null && exits.length) busY = y - GAP_Y / 2;
    y += 48;
    const inner = step.steps || [];
    const firstAt = nodes.length;
    if (inner.length) walk(inner, depth + 1);
    else place('empty', `${step.id}:empty`, step);
    if (col > 0) newRow(0);
    else y -= GAP_Y;
    // Quay lại ô đầu của vòng lặp
    const first = nodes[firstAt]!;
    const nested = inner[0]?.type === 'loop' ? loops.find((l) => l.id === inner[0]!.id) : undefined;
    const backY = y + 32;
    const backX = box.x + 22;
    const headY = nested ? nested.y + 24 : first.y + H / 2;
    const headX = (nested ? nested.x : first.x) - 2;
    for (const e of exits) {
      const fromY = e.from ? e.from.y + e.from.h : e.y;
      edge(
        e.via !== undefined
          ? `M${e.x} ${e.y}H${e.via}V${backY}H${backX}V${headY}H${headX}`
          : `M${e.x} ${fromY}V${backY}H${backX}V${headY}H${headX}`,
        'back'
      );
    }
    label(backX + 14, backY + 18, 'Làm lại từ đầu', 'back');
    box.h = backY + 32 - box.y;
    y = box.y + box.h + GAP_Y;
    col = 0;
    busY = null;
    const outX = colX(0) + W / 2;
    exits = [{ x: outX, y: box.y + box.h, tone: 'line' }];
    label(
      outX + 14,
      box.y + box.h + 30,
      step.params.mode === 'count' ? `Đủ ${loopAmount(step)}` : `Hết ${loopAmount(step)}`,
      'line'
    );
  }

  place('start', 'start');
  walk(steps, 0);
  const end = place('end', 'end');
  return {
    nodes,
    edges,
    labels,
    loops,
    width: left * 2 + innerW,
    height: Math.max(end.y + end.h, y + H) + 24,
  };
}
