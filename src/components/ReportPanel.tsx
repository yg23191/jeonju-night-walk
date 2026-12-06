import type { Ref } from 'react'
import { ChipButton } from './ChipControls.tsx'
import type { SegmentReport, ReportReason } from '../lib/segmentReports.ts'
import { reasonLabels } from '../lib/segmentReports.ts'
import { formatNumber as fmt, formatDate as dateLabel } from '../lib/format.ts'

interface Props {
  headingRef:Ref<HTMLHeadingElement>; device:{start:()=>void;notice:string;accuracy?:number}; ready:boolean
  manual:boolean; hasManualStart:boolean; hasDraft:boolean; trim:[number,number]; draftMeters:number
  reason:ReportReason; saving:boolean; shared:boolean; canSubmit:boolean; editingReport?:string
  mine:Omit<SegmentReport,'client'>[]
  onClose:()=>void; onAhead:()=>void; onManual:()=>void; onSave:()=>void; onCancel:()=>void
  onTrim:(value:[number,number])=>void; onReason:(value:ReportReason)=>void
  onEdit:(report:Omit<SegmentReport,'client'>)=>void; onDelete:(id:string)=>void
}
export function ReportPanel({headingRef,device,ready,manual,hasManualStart,hasDraft,trim,draftMeters,reason,saving,shared,canSubmit,editingReport,mine,onClose,onAhead,onManual,onSave,onCancel,onTrim,onReason,onEdit,onDelete}:Props) {
  return <section className="night-card report-card" id="walk-report" aria-labelledby="walk-report-title" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();onClose()}}}><div className="section-title"><h2 id="walk-report-title" ref={headingRef} tabIndex={-1}>눈앞의 어두운 길 제보</h2><ChipButton className="report-close" aria-label="어두운 길 제보 닫기" onClick={onClose}>×</ChipButton></div><p className="night-muted">직선 골목부터 첫 모퉁이까지 선택하고 등록 전에 수정합니다.</p><ChipButton className="secondary-action" onClick={device.start}>내 위치·방향 사용</ChipButton>{device.notice&&<p className="night-muted">{device.notice}{device.accuracy!==undefined?` · 위치 오차 약 ${fmt(device.accuracy)} m`:''}</p>}<ChipButton className="primary-action" disabled={!ready} onClick={onAhead}>앞쪽 길이 어두워요</ChipButton><ChipButton className="text-button" disabled={!ready} onClick={onManual}>지도에서 구간 직접 선택</ChipButton>
          {manual&&<p className="night-notice">{hasManualStart?'끝점을 선택해 주세요.':'시작점을 선택해 주세요.'}</p>}
          {hasDraft&&<div className="draft-editor"><p>선택 길이 <b>{fmt(trim[1]-trim[0])} m</b></p><label>시작점 {fmt(trim[0])} m<input type="range" aria-label="제보 시작점 m" min="0" max={draftMeters} step="0.5" value={trim[0]} onChange={e=>onTrim([Math.min(Number(e.target.value),trim[1]-.5),trim[1]])}/></label><label>끝점 {fmt(trim[1])} m<input type="range" aria-label="제보 끝점 m" min="0" max={draftMeters} step="0.5" value={trim[1]} onChange={e=>onTrim([trim[0],Math.max(trim[0]+.5,Number(e.target.value))])}/></label><label>제보 사유<select aria-label="제보 사유" value={reason} onChange={e=>onReason(e.target.value as ReportReason)}>{Object.entries(reasonLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><ChipButton className="primary-action" disabled={!shared||saving||!canSubmit} onClick={onSave}>{saving?'저장 중…':editingReport?'제보 수정 등록':'구간 제보 등록'}</ChipButton><ChipButton className="text-button" disabled={saving} onClick={onCancel}>취소</ChipButton></div>}
          <p className="night-muted">구간과 서버 등록 시각만 저장합니다. 현재 위치·휴대폰 방향은 저장하지 않습니다.</p>
          {!!mine.length&&<details><summary>이 브라우저의 구간 제보 {mine.length}건</summary>{mine.slice(0,20).map(report=><div className="own-report" key={report.id}><span>{dateLabel(report.createdAt)} · {reasonLabels[report.reason]}</span><ChipButton disabled={saving} onClick={()=>onEdit(report)}>수정</ChipButton><ChipButton disabled={saving} onClick={()=>onDelete(report.id)}>삭제</ChipButton></div>)}</details>}
        </section>
}
