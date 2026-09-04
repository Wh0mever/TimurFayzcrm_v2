import React, { useMemo, useRef, useState } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import Button from '@/components/ui/Button'
import { Checkbox, MenuItem, FormHelperText, Select } from '@mui/material'
import { Notification, toast } from '@/components/ui'
import dayjs from 'dayjs'
import rtkQueryService from '@/services/RtkQueryService'
import { student } from '@/@types/student'
import { groups } from '@/@types/group'
import { HiSwitchHorizontal } from 'react-icons/hi'

interface MassTransferDialogProps {
    isOpen: boolean
    setIsOpen: (open: boolean) => void
    groupData: groups
    studentsArray: student[]
    refetch: () => void
}

interface PreviewRow {
    student_id: number
    full_name: string
    balance_before: string
    refund: string
    charge: string
    balance_after: string
}

interface PreviewResult {
    dry_run: boolean
    students: PreviewRow[]
    skipped: { student_id: number; full_name: string; reason: string }[]
    totals: { count: number; skipped_count: number; refund_sum: string; charge_sum: string }
    warnings: string[]
    group_to?: { id: number | null; name: string; price: string }
    new_group_created?: boolean
}

interface NewGroupForm {
    name: string
    start_date: string
    end_date: string
    price: string
}

const fmtMoney = (v: string) => Number(v).toLocaleString('ru-RU')

// Первое понятное сообщение из тела ошибки DRF: detail -> non_field_errors -> вложенные поля (new_group.price: ...)
const extractError = (e: unknown, fallback: string): string => {
    const err = e as { data?: unknown }
    const data = err?.data
    if (!data || typeof data !== 'object') return fallback
    const d = data as Record<string, unknown>
    if (typeof d.detail === 'string') return d.detail
    const walk = (v: unknown, path: string): string | null => {
        if (typeof v === 'string') return path ? `${path}: ${v}` : v
        if (Array.isArray(v)) { for (const x of v) { const r = walk(x, path); if (r) return r } return null }
        if (v && typeof v === 'object') {
            for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
                const r = walk(x, k === 'non_field_errors' ? path : path ? `${path}.${k}` : k)
                if (r) return r
            }
        }
        return null
    }
    return walk(d, '') || fallback
}

const MassTransferDialog: React.FC<MassTransferDialogProps> = ({
    isOpen,
    setIsOpen,
    groupData,
    studentsArray,
    refetch,
}) => {
    const [loading, setLoading] = useState(false)
    const [selectedGroupId, setSelectedGroupId] = useState<number>(0)
    const [joinedDate, setJoinedDate] = useState<string>('')
    const [preview, setPreview] = useState<PreviewResult | null>(null)
    // По умолчанию отмечены все студенты группы
    const [uncheckedIds, setUncheckedIds] = useState<Set<number>>(new Set())
    // «Создать новую группу»: клон текущей (отдел, преподаватель, расписание)
    // с новыми датами и ценой — перенос на следующий год одной кнопкой
    const [createNew, setCreateNew] = useState(false)
    // защита от устаревшего ответа dry-run: любое изменение формы инвалидирует запрос
    const previewReqId = useRef(0)
    const [newGroup, setNewGroup] = useState<NewGroupForm>({
        name: '',
        start_date: '',
        end_date: '',
        price: '',
    })

    // Целевые группы — того же отдела, что и текущая. Если отдел неизвестен
    // (детали группы его не отдали) — показываем все группы, а не подставляем
    // SCHOOL: на садовских инстансах это давало пустой список и «мёртвую» кнопку.
    const { data: allGroups, isLoading: groupsLoading } = rtkQueryService.useGetAllGroupsQuery({
        params: groupData?.department ? { department: groupData.department as string } : {},
    })
    const [massTransfer] = rtkQueryService.useMassTransferStudentsMutation()

    const allGroupsData = allGroups?.results || allGroups || []
    const availableGroups = allGroupsData.filter(
        (g: groups) => g.id && g.id !== groupData?.id,
    )

    const selectedStudents = useMemo(
        () => (studentsArray || []).filter((s) => !uncheckedIds.has(s.id as number)),
        [studentsArray, uncheckedIds],
    )

    // Любое изменение формы делает предпросмотр неактуальным
    const invalidatePreview = () => {
        previewReqId.current += 1
        setPreview(null)
    }

    const toggleStudent = (id: number) => {
        const next = new Set(uncheckedIds)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        setUncheckedIds(next)
        invalidatePreview()
    }

    const toggleAll = () => {
        if (uncheckedIds.size > 0) setUncheckedIds(new Set())
        else setUncheckedIds(new Set((studentsArray || []).map((s) => s.id as number)))
        invalidatePreview()
    }

    const onSelectGroup = (id: number) => {
        setSelectedGroupId(id)
        const g = availableGroups.find((g: groups) => g.id === id)
        // Дата зачисления по умолчанию: старт целевой группы, но не раньше
        // сегодняшнего дня. Иначе перенос в уже идущую (или прошлогоднюю)
        // группу до-начислил бы все месяцы с её старта — до 12 месяцев разом.
        const today = dayjs().format('YYYY-MM-DD')
        if (g?.start_date) {
            setJoinedDate(g.start_date > today ? g.start_date : today)
        }
        invalidatePreview()
    }

    const toggleCreateNew = (on: boolean) => {
        setCreateNew(on)
        setSelectedGroupId(0)
        if (on) {
            const start = dayjs().format('YYYY-MM-DD')
            const end = dayjs().add(1, 'year').subtract(1, 'day').format('YYYY-MM-DD')
            const y = dayjs().year()
            setNewGroup({
                name: groupData?.name ? `${groupData.name} ${y}/${String(y + 1).slice(-2)}` : '',
                start_date: start,
                end_date: end,
                price: String(groupData?.price ?? ''),
            })
            setJoinedDate(start)
        } else {
            setJoinedDate('')
        }
        invalidatePreview()
    }

    const updateNewGroup = (field: keyof NewGroupForm, value: string) => {
        setNewGroup((prev) => ({ ...prev, [field]: value }))
        if (field === 'start_date' && value) {
            const today = dayjs().format('YYYY-MM-DD')
            setJoinedDate(value > today ? value : today)
        }
        invalidatePreview()
    }

    const priceValid = newGroup.price !== '' && /^\d+(\.\d{1,2})?$/.test(newGroup.price)

    const newGroupValid =
        newGroup.name.trim() !== '' &&
        newGroup.name.trim().length <= 255 &&
        newGroup.start_date !== '' &&
        newGroup.end_date !== '' &&
        newGroup.end_date > newGroup.start_date &&
        priceValid

    // окно дат целевой группы — дата зачисления обязана попадать в него
    const selectedGroup = availableGroups.find((g: groups) => g.id === selectedGroupId)
    const targetWindow = createNew
        ? { start: newGroup.start_date, end: newGroup.end_date }
        : { start: selectedGroup?.start_date || '', end: selectedGroup?.end_date || '' }
    const joinedInWindow =
        !!joinedDate &&
        (!targetWindow.start || joinedDate >= targetWindow.start) &&
        (!targetWindow.end || joinedDate <= targetWindow.end)

    const targetReady = (createNew ? newGroupValid : !!selectedGroupId) && joinedInWindow

    const notify = (type: 'success' | 'danger', text: string) => {
        toast.push(
            <Notification title={type === 'success' ? 'Готово' : 'Ошибка'} type={type}>
                {text}
            </Notification>,
        )
    }

    const runTransfer = async (dryRun: boolean) => {
        if (!targetReady || !joinedDate || selectedStudents.length === 0) return
        // Применение с до-начислениями — только через явное подтверждение суммы
        if (!dryRun && preview && Number(preview.totals.charge_sum) > 0) {
            const details = preview.warnings.length ? `\n\n${preview.warnings.join('\n')}` : ''
            const ok = confirm(
                `ВНИМАНИЕ: студентам будет начислено ${fmtMoney(preview.totals.charge_sum)} сум ` +
                    `(${preview.totals.count} студ.).${details}\n\nПродолжить?`,
            )
            if (!ok) return
        }
        const myReqId = previewReqId.current
        setLoading(true)
        try {
            const res = await massTransfer({
                data: {
                    student_ids: selectedStudents.map((s) => s.id),
                    group_from: groupData?.id,
                    ...(createNew
                        ? {
                              new_group: {
                                  name: newGroup.name.trim(),
                                  start_date: newGroup.start_date,
                                  end_date: newGroup.end_date,
                                  price: newGroup.price,
                              },
                          }
                        : { group_to: selectedGroupId }),
                    joined_date: joinedDate,
                    dry_run: dryRun,
                    // применение: сервер сверит суммы с подтверждёнными в предпросмотре
                    ...(!dryRun && preview
                        ? {
                              expected_charge_sum: preview.totals.charge_sum,
                              expected_refund_sum: preview.totals.refund_sum,
                          }
                        : {}),
                },
            }).unwrap()

            if (dryRun) {
                // форму успели изменить, пока ждали ответ — этот предпросмотр уже неактуален
                if (previewReqId.current !== myReqId) return
                setPreview(res as PreviewResult)
            } else {
                const r = res as PreviewResult
                notify(
                    'success',
                    r.new_group_created
                        ? `Создана группа «${r.group_to?.name}», перенесено студентов: ${r.totals.count}`
                        : `Перенесено студентов: ${r.totals.count}`,
                )
                refetch()
                handleClose()
            }
        } catch (e: unknown) {
            notify('danger', extractError(e, 'Не удалось выполнить перенос'))
            // после неудачного применения — только через новый предпросмотр
            if (!dryRun) invalidatePreview()
        } finally {
            setLoading(false)
        }
    }

    const handleClose = () => {
        setIsOpen(false)
        setSelectedGroupId(0)
        setJoinedDate('')
        setPreview(null)
        setUncheckedIds(new Set())
        setCreateNew(false)
    }

    return (
        <Dialog isOpen={isOpen} onClose={handleClose} width={720}>
            <div className="flex flex-col p-2 max-h-[80vh] overflow-y-auto">
                <div className="flex items-center gap-2 mb-4">
                    <HiSwitchHorizontal size={24} className="text-blue-600" />
                    <h2 className="text-xl font-semibold">Перенос группы: {groupData?.name}</h2>
                </div>

                {/* Выбор студентов */}
                <div className="mb-4 border rounded-lg">
                    <div className="flex items-center justify-between px-3 py-2 border-b bg-gray-50">
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                            <Checkbox
                                size="small"
                                checked={uncheckedIds.size === 0}
                                indeterminate={uncheckedIds.size > 0 && selectedStudents.length > 0}
                                onChange={toggleAll}
                            />
                            <span className="font-medium">
                                Студенты ({selectedStudents.length} из {(studentsArray || []).length})
                            </span>
                        </label>
                        <span className="text-xs text-gray-500">снимите галочку, чтобы не переносить</span>
                    </div>
                    <div className="max-h-52 overflow-y-auto">
                        {(studentsArray || []).map((s) => (
                            <label
                                key={s.id}
                                className="flex items-center justify-between px-3 py-1 hover:bg-gray-50 cursor-pointer"
                            >
                                <span className="flex items-center gap-2">
                                    <Checkbox
                                        size="small"
                                        checked={!uncheckedIds.has(s.id as number)}
                                        onChange={() => toggleStudent(s.id as number)}
                                    />
                                    {s.full_name}
                                </span>
                                <span
                                    className={
                                        Number(s.balance) < 0 ? 'text-red-500 text-sm' : 'text-gray-500 text-sm'
                                    }
                                >
                                    {fmtMoney(String(s.balance ?? 0))} сум
                                </span>
                            </label>
                        ))}
                    </div>
                </div>

                {/* Режим: существующая группа или новая */}
                <label className="flex items-center gap-2 mb-3 cursor-pointer select-none">
                    <Checkbox size="small" checked={createNew} onChange={(e) => toggleCreateNew(e.target.checked)} />
                    <span className="font-medium">Создать новую группу</span>
                    <span className="text-xs text-gray-500">
                        — клон этой группы (отдел, преподаватель, расписание) с новыми датами и ценой
                    </span>
                </label>

                {createNew && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4 p-3 rounded-lg border bg-gray-50">
                        <div className="sm:col-span-2">
                            <label className="block text-sm font-medium mb-2">Название новой группы *</label>
                            <input
                                type="text"
                                maxLength={255}
                                className="w-full h-[44px] border rounded-md px-3"
                                value={newGroup.name}
                                onChange={(e) => updateNewGroup('name', e.target.value)}
                            />
                            {newGroup.name.trim() === (groupData?.name || '').trim() && (
                                <FormHelperText>Имя совпадает с текущей группой — в списках их будет не отличить</FormHelperText>
                            )}
                        </div>
                        <div>
                            <label className="block text-sm font-medium mb-2">Дата начала *</label>
                            <input
                                type="date"
                                className="w-full h-[44px] border rounded-md px-3"
                                value={newGroup.start_date}
                                onChange={(e) => updateNewGroup('start_date', e.target.value)}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium mb-2">Дата окончания *</label>
                            <input
                                type="date"
                                className="w-full h-[44px] border rounded-md px-3"
                                value={newGroup.end_date}
                                onChange={(e) => updateNewGroup('end_date', e.target.value)}
                            />
                            {newGroup.end_date && newGroup.start_date && newGroup.end_date <= newGroup.start_date && (
                                <FormHelperText error>Окончание должно быть позже начала</FormHelperText>
                            )}
                        </div>
                        <div>
                            <label className="block text-sm font-medium mb-2">Цена в месяц, сум *</label>
                            <input
                                type="number"
                                min={0}
                                className="w-full h-[44px] border rounded-md px-3"
                                value={newGroup.price}
                                onChange={(e) => updateNewGroup('price', e.target.value)}
                            />
                            {newGroup.price !== '' && !priceValid && (
                                <FormHelperText error>Цена: неотрицательное число, не более 2 знаков после точки</FormHelperText>
                            )}
                            {priceValid && Number(newGroup.price) === 0 && (
                                <FormHelperText error>Цена 0 — списания по группе будут нулевыми</FormHelperText>
                            )}
                        </div>
                    </div>
                )}

                {/* Целевая группа и дата */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                    <div className={createNew ? 'hidden' : ''}>
                        <label className="block text-sm font-medium mb-2">Целевая группа *</label>
                        <Select
                            value={selectedGroupId || ''}
                            onChange={(e) => onSelectGroup(Number(e.target.value))}
                            disabled={groupsLoading || availableGroups.length === 0}
                            sx={{ width: '100%', height: '44px' }}
                            displayEmpty
                        >
                            <MenuItem value="" disabled>
                                {groupsLoading ? 'Загрузка...' : 'Выберите группу'}
                            </MenuItem>
                            {availableGroups.map((g: groups) => (
                                <MenuItem key={g.id} value={g.id}>
                                    {g.name}
                                    {g.start_date ? ` (с ${g.start_date})` : ''}
                                </MenuItem>
                            ))}
                        </Select>
                        {availableGroups.length === 0 && !groupsLoading && (
                            <FormHelperText>Нет доступных групп для переноса</FormHelperText>
                        )}
                    </div>
                    <div>
                        <label className="block text-sm font-medium mb-2">Дата зачисления *</label>
                        <input
                            type="date"
                            className="w-full h-[44px] border rounded-md px-3"
                            value={joinedDate}
                            min={targetWindow.start || undefined}
                            max={targetWindow.end || undefined}
                            onChange={(e) => {
                                setJoinedDate(e.target.value)
                                invalidatePreview()
                            }}
                        />
                        {joinedDate && !joinedInWindow ? (
                            <FormHelperText error>
                                Дата должна быть в пределах обучения целевой группы ({targetWindow.start} — {targetWindow.end})
                            </FormHelperText>
                        ) : (
                            <FormHelperText>
                                По умолчанию — дата старта целевой группы. Дата в прошлом = до-начисление за прошедшие месяцы.
                            </FormHelperText>
                        )}
                    </div>
                </div>

                {/* Предпросмотр */}
                {preview && (
                    <div className="mb-4">
                        {preview.warnings.length > 0 && (
                            <div className="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-sm">
                                {preview.warnings.map((w, i) => (
                                    <div key={i}>⚠ {w}</div>
                                ))}
                            </div>
                        )}
                        <div className="border rounded-lg overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="text-left px-3 py-2">Студент</th>
                                        <th className="text-right px-3 py-2">Баланс</th>
                                        <th className="text-right px-3 py-2">Возврат</th>
                                        <th className="text-right px-3 py-2">Начисление</th>
                                        <th className="text-right px-3 py-2">Баланс после</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {preview.students.map((r) => (
                                        <tr key={r.student_id} className="border-t">
                                            <td className="px-3 py-1">{r.full_name}</td>
                                            <td className="text-right px-3 py-1">{fmtMoney(r.balance_before)}</td>
                                            <td className="text-right px-3 py-1 text-green-600">
                                                {Number(r.refund) > 0 ? `+${fmtMoney(r.refund)}` : '—'}
                                            </td>
                                            <td className="text-right px-3 py-1 text-red-600">
                                                {Number(r.charge) > 0 ? `−${fmtMoney(r.charge)}` : '—'}
                                            </td>
                                            <td
                                                className={`text-right px-3 py-1 font-medium ${
                                                    Number(r.balance_after) < 0 ? 'text-red-600' : ''
                                                }`}
                                            >
                                                {fmtMoney(r.balance_after)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {preview.skipped.length > 0 && (
                            <div className="mt-2 text-sm text-gray-500">
                                Будут пропущены ({preview.skipped.length}):{' '}
                                {preview.skipped.map((s) => `${s.full_name} (${s.reason.toLowerCase()})`).join(', ')}
                            </div>
                        )}
                        <div className="mt-2 text-sm font-medium">
                            Итого: перенос {preview.totals.count} студентов, возвраты{' '}
                            {fmtMoney(preview.totals.refund_sum)} сум, начисления {fmtMoney(preview.totals.charge_sum)} сум
                        </div>
                    </div>
                )}

                {/* Кнопки */}
                <div className="flex gap-3 pt-2">
                    <Button variant="default" onClick={handleClose} disabled={loading} className="flex-1">
                        Отмена
                    </Button>
                    {!preview ? (
                        <Button
                            variant="solid"
                            onClick={() => runTransfer(true)}
                            loading={loading}
                            disabled={loading || !targetReady || !joinedDate || selectedStudents.length === 0}
                            className="flex-1"
                        >
                            Предпросмотр
                        </Button>
                    ) : (
                        <Button
                            variant="solid"
                            onClick={() => runTransfer(false)}
                            loading={loading}
                            disabled={loading || preview.totals.count === 0}
                            className="flex-1 bg-green-600 hover:bg-green-700"
                        >
                            Перенести {preview.totals.count} студентов
                        </Button>
                    )}
                </div>
            </div>
        </Dialog>
    )
}

export default MassTransferDialog
