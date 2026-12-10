function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) {
    element.textContent = text;
  }
  if (className) {
    element.className = className;
  }
  return element;
}

function position(value) {
  if (!value) {
    return '—';
  }
  return (value.line + 1) + ':' + (value.column + 1);
}

function extent(start, end) {
  return position(start) + ' → ' + position(end);
}

function table(headers, rows) {
  const element = node('table');
  const head = node('thead');
  const header = node('tr');
  for (const label of headers) {
    header.append(node('th', label));
  }
  head.append(header);
  element.append(head);
  const body = node('tbody');
  for (const data of rows) {
    const row = node('tr');
    for (const value of data) {
      const cell = node('td');
      if (value instanceof Node) {
        cell.append(value);
      } else {
        cell.textContent = String(value ?? '—');
      }
      row.append(cell);
    }
    body.append(row);
  }
  element.append(body);
  return element;
}

const reasons = {
  'unmapped': '没有映射锚点',
  'source-content': '源码正文未核实',
  'copy-mismatch': '生成片段与源码不一致',
  'unregistered': '未登记责任区',
  'line-break': '换行缺少来源证据',
  'outside-bundle': '超出构建范围',
  'no-bundle-frame': '无本脚本栈帧',
  'site-region': '现场与登记区不符',
  'unknown-site': '未登记现场',
  'missing-witness': '缺少责任区现场',
  'no-complete-copy': '该原稿范围没有完整副本',
  'receipt-digest': '票据内容摘要不符',
  'receipt-build': '票据属于其他构建',
  'receipt-gap': '摘录没有连续覆盖选区',
  'receipt-length': '选区长度不符',
  'receipt-source-stale': '源码正文或摘要已变化',
  'receipt-copy-mismatch': '副本与构建映射不一致',
  'receipt-origin-mismatch': '副本来源映射不一致',
  'receipt-incomplete': '票据未覆盖完整范围',
  'receipt-invalid': '票据内容无法解析',
  'receipt-copy-missing': '票据缺少一份完整副本',
  'receipt-copy-unknown': '票据含本构建不存在的副本',
  'receipt-copy-repeated': '副本重复登记',
  'receipt-copy-status': '副本完整状态标记不符',
  'receipt-copy-invalid': '副本记录无效',
  'receipt-claim-scope': '领取范围与登记责任区不符',
  'receipt-partial-missing': '有部分复制出现未标明',
  'receipt-partial-unknown': '票据列出未知的部分副本',
  'receipt-partial-unlisted': '票据未列出部分副本清单',
  'receipt-witness-repeated': '现场证据重复',
  'receipt-witness-mismatch': '现场证据与映射不符',
  'receipt-witness-missing': '责任区缺少现场证据',
  'receipt-invalid-witness-use': '现场证据使用不合法',
  'receipt-witness-unused': '现场证据未被分配',
  'receipt-region-repeated': '责任区重复分配',
  'receipt-region-missing': '责任区缺少分配',
  'receipt-assignment-mismatch': '责任区分配与摘录长度不符',
};

function reason(code) {
  return reasons[code] ?? code;
}

function badge(status) {
  const label = status === 'complete' ? '完整' : status === 'partial' ? '部分' : String(status ?? '—');
  const element = node('span', label);
  element.className = 'badge badge-' + (status ?? 'unknown');
  return element;
}

function button(label, action) {
  const element = node('button', label);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

export function options(select, choices, value, label) {
  const items = choices.map(choice => {
    const item = node('option', label(choice));
    item.value = value(choice);
    return item;
  });
  select.replaceChildren(...items);
}

export function paintBuild(target, entry) {
  const map = entry.map;
  const heading = node('h2', map.file);
  const description = node('p', map.lines + ' 行 · ' + map.mapped + ' 个源锚点 · ' + map.unmapped + ' 个拼装锚点');
  const marks = table(['片段', '输入', '生成区间'], entry.pieces.map(piece => [
    piece.id,
    piece.source || '拼装器',
    extent(piece.start, piece.end),
  ]));
  target.replaceChildren(heading, description, marks);
}

export function paintInspection(target, result) {
  const { bounds, inspection, decision } = result;
  const heading = node('h3', extent(bounds.start, bounds.end));
  const summary = node('p', '已确认 ' + inspection.verified + ' / ' + inspection.units + ' 个 UTF-16 单元');
  const regionRows = decision.assignments.map(item => [
    item.region,
    item.owner,
    item.units,
    item.evidence.join(', ') || '待采集',
  ]);
  const children = [heading, summary, table(['责任区', '维护组', '覆盖长度', '现场'], regionRows)];
  if (decision.issues.length) {
    children.push(table(['待处理', '范围'], decision.issues.map(issue => [
      reason(issue.reason),
      issue.region ?? extent(issue.start, issue.end),
    ])));
  }
  const details = node('details');
  details.append(node('summary', '逐段映射'));
  details.append(table(['生成位置', '源码', '原位置', '区'], inspection.parts.map(part => [
    extent(part.start, part.end),
    part.source ?? reason(part.reason),
    position(part.originalStart),
    part.region ?? '—',
  ])));
  children.push(details);
  target.replaceChildren(...children);
}

export function paintContext(target, context) {
  const { location } = context;
  const heading = node('h3', position(location.start) + ' 的原位置');
  const source = node('p', location.source ?? reason(location.reason));
  const excerpt = node('pre');
  for (const row of context.original) {
    const line = node('div', (row.line + 1) + '  ' + row.text);
    if (row.current) {
      line.className = 'current';
    }
    excerpt.append(line);
  }
  target.replaceChildren(heading, source, excerpt);
}

export function paintRegion(target, value, select, claimAll) {
  const { region, text, digest, occurrences, completeCount, partialCount } = value;
  const title = node('h3', region.title);
  const source = node('p', region.source + ' · ' + region.owner);
  source.title = digest;
  const original = node('pre', text);
  const rows = occurrences.map((item, index) => [
    item.ordinal ?? index + 1,
    badge(item.status),
    extent(item.originalStart, item.originalEnd),
    item.anchors,
    button(extent(item.start, item.end), () => select(item.start, item.end)),
  ]);
  const children = [
    title,
    source,
    original,
    table(['副本', '状态', '源码范围', '映射段数', '选择生成范围'], rows),
  ];
  if (typeof claimAll === 'function') {
    const claimButton = button(
      '一次签发全部 ' + completeCount + ' 份完整副本',
      () => claimAll(region.id),
    );
    claimButton.className = 'primary claim-copies';
    claimButton.dataset.region = region.id;
    children.push(claimButton);
  }
  const note = node('p');
  note.className = 'claim-note';
  note.textContent = partialCount > 0
    ? '完整副本会在同一次签发中全部领取；另有 ' + partialCount
      + ' 处只复制部分原稿的出现已标为「部分」，不纳入领取。相接映射片段合并计为同一份副本。'
    : '同一段原稿的每份完整副本都会在同一次签发中领取；副本之间无关的生成文字不属于交接。相接映射片段合并计为同一份。';
  children.push(note);
  target.replaceChildren(...children);
}

export function paintClaimInspection(target, decision) {
  const { claim, inventory, assignments, issues } = decision;
  const unitTotal = assignments[0]?.units ?? 0;
  const heading = node('h3', '副本领取 · ' + claim.region + ' · ' + extent(claim.start, claim.end));
  const summary = node('p', '完整副本 ' + inventory.complete.length
    + ' 份 · 部分出现 ' + inventory.partial.length + ' 处 · 合计 ' + unitTotal + ' 个 UTF-16 单元');
  const rows = inventory.copies.map(copy => [
    copy.ordinal,
    badge(copy.status),
    extent(copy.generatedStart, copy.generatedEnd),
    extent(copy.start, copy.end),
    copy.anchors,
    copy.units,
    copy.witnessIds.length ? copy.witnessIds.join(', ') : '—',
  ]);
  const children = [
    heading,
    summary,
    table(['#', '状态', '生成范围', '原稿范围', '映射段数', '长度', '现场'], rows),
  ];
  if (issues.length) {
    children.push(table(['待处理', '范围'], issues.map(issue => [
      reason(issue.reason),
      issue.region ?? extent(issue.start, issue.end),
    ])));
  }
  const details = node('details');
  details.append(node('summary', '领取口径'));
  details.append(node('p', '一次签发领取该登记原稿范围内的全部完整副本；独立副本之间的无关生成文字（其他责任区正文、拼装注释等）不进入票据。被映射锚点拆成相接片段的同一副本仍只算一份。只复制选区一部分的出现标为「部分」并单列。'));
  children.push(details);
  target.replaceChildren(...children);
}

export function paintCapture(target, run, focus) {
  const header = node('h3', run.id + ' · 浏览器现场');
  const duration = (run.finished - run.started).toFixed(2);
  const resource = node('p', '演练 ' + duration + ' ms · 脚本 ' + run.resource.decodedBodySize + ' 字节');
  const details = run.events.map(event => {
    const content = node('details');
    const summary = node('summary', event.label + ' · ' + (reason(event.reason) ?? event.primary.region));
    content.append(summary);
    if (event.frames.length) {
      content.append(table(['函数', '生成位置', '源码', '原位置'], event.frames.map(frame => [
        frame.functionName || '匿名',
        button(position(frame.position), () => focus(frame.position)),
        frame.source ?? reason(frame.reason),
        position(frame.original),
      ])));
    }
    return content;
  });
  target.replaceChildren(header, resource, ...details);
}

export function paintHistory(target, state, open) {
  const rows = state.handoffs.map(item => {
    const scope = item.mode === 'copies'
      ? item.region + ' · 全部 ' + item.copies + ' 份完整副本'
        + (item.partial ? ' · 部分 ' + item.partial + ' 处' : '')
      : extent(item.start, item.end);
    return [
      item.run ?? '—',
      scope,
      item.owners.join('、'),
      button('领取 ' + item.id.slice(0, 8), () => open(item.id)),
    ];
  });
  if (!rows.length) {
    target.replaceChildren(node('p', '本会话尚未签发交接包。'));
    return;
  }
  target.replaceChildren(table(['采集批', '领取范围', '维护组', '票号'], rows));
}

function paintCopyRecord(copy) {
  const group = node('details');
  const mark = copy.status === 'complete' ? '完整' : '部分';
  group.append(node('summary', '副本 ' + copy.ordinal + ' · ' + mark + ' · ' + copy.source
    + ' · 生成 ' + extent(copy.generatedStart, copy.generatedEnd)
    + ' ← 原稿 ' + extent(copy.start, copy.end)));
  group.append(node('p', '映射段数 ' + copy.anchors + ' · 长度 ' + copy.units
    + ' UTF-16 单元' + (copy.witnessIds?.length ? ' · 现场 ' + copy.witnessIds.join(', ') : '')));
  group.append(node('pre', copy.text));
  return group;
}

export function paintPacket(target, packet) {
  const title = node('h3', '已领取 ' + packet.id.slice(0, 12));
  const save = button('下载交接 JSON', () => {
    const body = new Blob([JSON.stringify(packet, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(body);
    const link = node('a');
    link.href = url;
    link.download = 'atlas-' + packet.id.slice(0, 12) + '.json';
    target.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const children = [title];
  if (packet.kind === 'copies' || packet.claim) {
    const partialCount = packet.partialCopies?.length ?? 0;
    children.push(node('p', packet.copies.length + ' 份完整副本 · '
      + packet.witnesses.length + ' 条现场证据 · ' + partialCount + ' 处部分复制已标明'));
    const claimHeading = node('h4', '领取范围：' + packet.claim.region
      + ' · ' + extent(packet.claim.start, packet.claim.end));
    children.push(claimHeading);
    for (const copy of packet.copies) {
      children.push(paintCopyRecord(copy));
    }
    if (partialCount) {
      children.push(node('h4', '部分复制（不属于领取，仅标明）'));
      for (const copy of packet.partialCopies) {
        children.push(paintCopyRecord(copy));
      }
    }
  } else {
    children.push(node('p', packet.witnesses.length + ' 条现场证据 · ' + packet.excerpts.length + ' 个源码摘录'));
    for (const item of packet.excerpts) {
      const group = node('details');
      group.append(node('summary', item.source + ' · ' + extent(item.start, item.end)));
      group.append(node('pre', item.text));
      children.push(group);
    }
  }
  children.push(save);
  target.replaceChildren(...children);
}
