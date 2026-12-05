import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import * as api from '../src/lib/api';
import FlagList from '../src/components/FlagList';
import PermissionsEditor, { GrantMap, emptyGrants, grantsFromApi, grantsToPayload } from '../src/components/PermissionsEditor';
import Stepper from '../src/components/Stepper';
import { Badge, Button, Card, ErrorText, Field } from '../src/components/ui';
import { installApi, renderPage, withBase } from './utils';

describe('ui kit', () => {
  it('renders buttons in each variant and respects disabled', async () => {
    const onClick = vi.fn();
    render(<><Button onClick={onClick}>أ</Button><Button variant="ghost">ب</Button><Button variant="danger" disabled>ج</Button></>);
    await userEvent.click(screen.getByText('أ'));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByText('ج')).toBeDisabled();
  });
  it('labels fields, shows hints, and hides empty errors', () => {
    render(<><Field label="الاسم" hint="تلميح" /><ErrorText>{undefined}</ErrorText><ErrorText>خطأ ما</ErrorText></>);
    expect(screen.getByLabelText(/الاسم/)).toBeInTheDocument();
    expect(screen.getByText('تلميح')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('خطأ ما');
  });
  it('renders cards with and without a header, and badges in every tone', () => {
    render(<><Card title="عنوان" actions={<span>إجراء</span>}>جسم</Card><Card>بلا عنوان</Card>{(['navy', 'gold', 'danger', 'ok'] as const).map((t) => <Badge key={t} tone={t}>{t}</Badge>)}</>);
    expect(screen.getByText('عنوان')).toBeInTheDocument();
    expect(screen.getByText('إجراء')).toBeInTheDocument();
    expect(screen.getByText('بلا عنوان')).toBeInTheDocument();
    expect(screen.getByText('danger')).toBeInTheDocument();
  });
});

describe('Stepper', () => {
  it('marks finished, current and upcoming steps', () => {
    render(<Stepper steps={['أ', 'ب', 'ج']} current={1} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0].className).toMatch(/bg-ok/);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[2].className).toMatch(/text-navy\/60/);
  });
});

describe('FlagList', () => {
  const flag = { id: 'f1', category: 'number' as const, originalText: 'الاصل 500', editedText: 'المعدل 900', detail: 'رقم غير وارد', resolution: null, justification: null };
  it('renders nothing for no flags', () => {
    const { container } = render(<FlagList flags={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('lets the committee revert or justify, requiring a written reason', async () => {
    const onResolve = vi.fn();
    render(<FlagList flags={[flag]} onResolve={onResolve} />);
    expect(screen.getByText('تعديل مخالف للأصل')).toBeInTheDocument();
    const keep = screen.getByText('إبقاء التعديل مع المبرر');
    expect(keep).toBeDisabled();
    await userEvent.click(screen.getByText('التراجع واستعادة النص الأصلي'));
    expect(onResolve).toHaveBeenCalledWith('f1', { action: 'revert' });
    await userEvent.type(screen.getByPlaceholderText(/مبرر رسمي/), 'مبرر رسمي مكتوب كامل');
    await userEvent.click(keep);
    expect(onResolve).toHaveBeenCalledWith('f1', { action: 'justify', justification: 'مبرر رسمي مكتوب كامل' });
  });
  it('shows a resolved flag with its justification, and no controls when read-only', () => {
    render(<FlagList readOnly flags={[{ ...flag, resolution: 'justified', justification: 'سبب', originalText: null }, flag]} />);
    expect(screen.getByText('مبرَّر رسمياً')).toBeInTheDocument();
    expect(screen.getByText(/سبب/)).toBeInTheDocument();
    expect(screen.queryByText('التراجع واستعادة النص الأصلي')).not.toBeInTheDocument();
  });
});

describe('PermissionsEditor helpers', () => {
  it('builds an empty set of 15 off grants', () => {
    const g = emptyGrants();
    expect(Object.keys(g)).toHaveLength(15);
    expect(Object.values(g).every((x) => !x.isEnabled && x.durationMode === 'permanent')).toBe(true);
  });
  it('maps API grants in and out, converting expiry dates', () => {
    const g = grantsFromApi([
      { permissionKey: 3, isEnabled: true, durationMode: 'temporary', expiresAt: '2026-12-20T21:00:00.000Z', reviewInterval: '3m' },
      { permissionKey: 4, isEnabled: true, durationMode: 'permanent', expiresAt: null, reviewInterval: null },
    ]);
    expect(g[3]).toMatchObject({ isEnabled: true, durationMode: 'temporary', expiresAt: '2026-12-20', reviewInterval: '3m' });
    expect(g[4].reviewInterval).toBe('1m');
    const out = grantsToPayload(g);
    expect(out).toHaveLength(15);
    expect(out.find((p) => p.permissionKey === 3)!.expiresAt).toMatch(/^2026-12-20T/);
    expect(out.find((p) => p.permissionKey === 4)!.expiresAt).toBeNull();
    const noDate = grantsToPayload({ ...emptyGrants(), 5: { isEnabled: true, durationMode: 'temporary', expiresAt: '', reviewInterval: '1m' } });
    expect(noDate.find((p) => p.permissionKey === 5)!.expiresAt).toBeNull();
  });
});

describe('PermissionsEditor', () => {
  function Harness({ secretariat, readOnly }: { secretariat: boolean; readOnly?: boolean }) {
    const [v, setV] = useState<GrantMap>(emptyGrants());
    return <><PermissionsEditor value={v} onChange={setV} isSecretariatMember={secretariat} readOnly={readOnly} /><output data-testid="state">{JSON.stringify(v[1])}</output></>;
  }
  it('toggles a key and exposes duration and review settings', async () => {
    installApi(api, withBase({}));
    renderPage(<Harness secretariat={false} />);
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(15);
    await userEvent.click(boxes[0]);
    expect(screen.getByTestId('state')).toHaveTextContent('"isEnabled":true');
    const [duration, review] = screen.getAllByRole('combobox');
    await userEvent.selectOptions(duration, 'temporary');
    await userEvent.selectOptions(review, '3m');
    expect(screen.getByTestId('state')).toHaveTextContent('"durationMode":"temporary"');
    expect(screen.getByTestId('state')).toHaveTextContent('"reviewInterval":"3m"');
    const date = document.querySelector('input[type=date]') as HTMLInputElement;
    await userEvent.type(date, '2026-12-31');
    expect(screen.getByTestId('state')).toHaveTextContent('2026-12-31');
  });
  it('locks Secretariat-only keys for other members and shows the conditional badge', async () => {
    installApi(api, withBase({}));
    renderPage(<Harness secretariat={false} />);
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes[3]).toBeDisabled(); // key 4
    expect(boxes[9]).toBeDisabled(); // key 10
    expect(screen.getAllByText('لأمانة السر حصراً')).toHaveLength(2);
    expect(screen.getAllByText('مقفل شرطياً').length).toBeGreaterThan(0);
  });
  it('allows them for Secretariat members, and disables everything when read-only', async () => {
    installApi(api, withBase({}));
    const { unmount } = renderPage(<Harness secretariat />);
    expect((await screen.findAllByRole('checkbox'))[3]).toBeEnabled();
    unmount();
    renderPage(<Harness secretariat readOnly />);
    expect((await screen.findAllByRole('checkbox')).every((b) => (b as HTMLInputElement).disabled)).toBe(true);
  });
});
