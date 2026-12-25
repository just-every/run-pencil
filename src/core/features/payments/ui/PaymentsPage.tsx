import { useEffect, useState } from 'react'
import { formatUsd, paymentStateLabels, paymentMethodLabel, type PaymentState } from '../../../shared/payments'
import { api } from '../../../app/api'
import { shortDateTime } from '../../../shared/ui/shortDate'
import { PaymentComparison } from './PaymentComparison'
import { PaymentPeriod } from './PaymentPeriod'
import { UnconfirmedPlaces, type OpenPlace } from './UnconfirmedPlaces'
import './payments.css'

type Row = {withoutPlace:boolean;flowTitle:string;flowId:string;submittedAt:string;attempt:number;endUnconfirmed:boolean;conflict:string|null;responseId:string;provider:string;id:string|null;state:PaymentState;amount:number;total:number|null;refundedAmount:number;methodType:string|null;methodLast4:string|null;subscriptionStatus:string|null;at:string}
async function read<T>(path:string,data?:unknown):Promise<T> {
  const response=await fetch(path,{credentials:'same-origin',...(data===undefined ? {} : {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})})
  const body=await response.json() as T & {message?:string}
  if(!response.ok)throw new Error(body.message??'The payment request could not be completed.')
  return body
}

/** Reached from a response's existing payment record; financial mutations remain owner-only on the server. */
export function PaymentsPage({form}:{form?:string}) {
  const [rows,setRows]=useState<Row[]>([]),[open,setOpen]=useState<OpenPlace[]>([]),[state,setState]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const [selected,setSelected]=useState<Row>(),[amount,setAmount]=useState('10.00'),[confirmed,setConfirmed]=useState(false)
  const load=async()=>{const result=await read<{payments:Row[];openPlaces:OpenPlace[]}>(`/api/app/payments${state?'?state='+encodeURIComponent(state):''}`);setRows(result.payments);setOpen(result.openPlaces);return result.payments}
  const [zone,setZone]=useState<string>()
  useEffect(()=>{void api.workspace().then(workspace=>setZone(workspace.timeZone)).catch(()=>undefined)},[])
  useEffect(()=>{void load().catch(error=>setNotice(error.message))},[state])
  // The answer appears where the owner pressed: at the top for an order without a place, else above the ledger.
  const [top,setTop]=useState(false)
  const act=async(action:()=>Promise<void>,atTop=false)=>{setBusy(true);setNotice('');setTop(atTop);try{await action()}catch(error){setNotice(error instanceof Error?error.message:'Payment request failed.')}finally{setBusy(false)}}
  const remaining=(row:Row)=>(row.total??row.amount)-row.refundedAmount
  const homeless=rows.filter(row=>row.withoutPlace)
  return <main className="payments-page"><header><h1>Payments</h1><p>Stripe payments and refunds. Billing management belongs to Stripe’s customer portal.</p><a className="quiet-button focus-ring" href="/app/payment-support">Check one checkout by support code</a></header>
    {homeless.length?<section className="payments-list" aria-label="Paid without a place"><h2>Paid without a place</h2>
      <p role="alert">{homeless.length===1?'One order was':`${homeless.length} orders were`} paid after the last place was gone. Nothing was refunded. Refund, or set more places in the form’s Publication options. A confirmation email that has not gone out yet waits until the order has a place. Pencil does not write to the buyer about either, so tell them yourself.</p>
      {homeless.map(row=><article className="payments-row" key={row.responseId}><div><strong>{row.flowTitle}</strong><p>Submitted {shortDateTime(row.submittedAt,zone)} · <a href={`/app/flows/${encodeURIComponent(row.flowId)}/inbox?followUp=${encodeURIComponent(row.responseId)}`}>Open the submission</a></p></div>
        <button className="primary-button focus-ring" disabled={busy} onClick={()=>void act(async()=>{
          try{setNotice((await read<{message:string}>(`/api/app/payments/${encodeURIComponent(row.responseId)}/refund`,{amount:remaining(row),confirm:true})).message)}finally{await load()}
        },true)}>Refund {formatUsd(remaining(row))} in full</button></article>)}</section>:null}
    <UnconfirmedPlaces places={open} zone={zone} busy={busy} settle={(order,offerAgain)=>void act(async()=>{
      try{setNotice((await read<{message:string}>(`/api/app/payments/${encodeURIComponent(order)}/place`,{offerAgain})).message)}finally{await load()}
    },true)} />
    {notice&&top?<p role="status">{notice}</p>:null}
    <PaymentPeriod form={form} />
    <h2>Orders by current state</h2>
    <div className="payments-tools"><label>Status<select aria-label="Status" className="text-input" value={state} onChange={event=>setState(event.target.value)}><option value="">All statuses</option>{Object.entries(paymentStateLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <a className="secondary-button focus-ring" href={`/api/app/payments?format=csv${state?'&state='+encodeURIComponent(state):''}`}>Export orders</a><button className="secondary-button focus-ring" disabled={busy} onClick={()=>void act(async()=>{await load()})}>Refresh payments</button></div>
    {notice&&!top?<p role="status">{notice}</p>:null}
    <section aria-label="Payment ledger" className="payments-list">{rows.map(row=><article className="payments-row" key={row.responseId}>
      <div><strong>{paymentStateLabels[row.state]}</strong><p>Submitted {shortDateTime(row.submittedAt,zone)} · <a href={`/app/flows/${encodeURIComponent(row.flowId)}/inbox?followUp=${encodeURIComponent(row.responseId)}`}>Open the submission</a></p><p>{row.provider} · <code>{row.id??'Checkout unconfirmed'}</code></p>
        {!row.id || row.endUnconfirmed ? <p>Check Stripe for response <code>{row.responseId}</code>, attempt {row.attempt}. {row.endUnconfirmed ? 'Ending this checkout is unconfirmed.' : ''}</p> : null}
        {row.conflict ? <p role="alert">Conflicting Stripe evidence. Keep collection on hold and reconcile this attempt. Reference <code>{row.conflict}</code></p> : null}<p>{paymentMethodLabel(row.methodType)}{row.methodLast4?` · ending ${row.methodLast4}`:''}</p>{row.subscriptionStatus?<p>Subscription: {row.subscriptionStatus}</p>:null}</div>
      <div><p>{row.total===null?'Quoted':'Charged'} {formatUsd(row.total??row.amount)}</p><p>Refunded {formatUsd(row.refundedAmount)}</p>{['paid','partially_refunded'].includes(row.state)?<button className="quiet-button focus-ring" onClick={()=>{setSelected(row);setConfirmed(false)}}>Refund payment</button>:null}</div>
    </article>)}</section>
    {selected?<form className="payment-pricing" aria-label="Confirm refund" onSubmit={event=>{event.preventDefault();void act(async()=>{
      // A refused request can still have brought the ledger up to date with Stripe, so the amounts are read again either way.
      try{const refund=await read<{message:string}>(`/api/app/payments/${encodeURIComponent(selected.responseId)}/refund`,{amount:Math.round(Number(amount)*100),confirm:confirmed});setSelected(undefined);setNotice(refund.message)}
      finally{const current=await load();setConfirmed(false);setSelected(open=>open&&current.find(row=>row.responseId===open.responseId&&['paid','partially_refunded'].includes(row.state)))}
    })}}>
      <h2>Confirm refund</h2><p>Order submitted {shortDateTime(selected.submittedAt,zone)}. Stripe payment <code>{selected.id}</code>. Remaining {formatUsd((selected.total??selected.amount)-selected.refundedAmount)}.</p>
      <label>Refund amount (USD)<input className="text-input" type="number" min="0.01" max={((selected.total??selected.amount)-selected.refundedAmount)/100} step="0.01" required value={amount} onChange={event=>{setAmount(event.target.value);setConfirmed(false)}} /></label>
      <label className="payment-choice"><input type="checkbox" required checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} />I confirm a refund of {formatUsd(Math.round(Number(amount)*100))}</label>
      <div className="payments-tools"><button className="primary-button focus-ring" disabled={busy||!confirmed}>Issue refund</button><button type="button" className="secondary-button focus-ring" onClick={()=>setSelected(undefined)}>Cancel refund</button></div>
    </form>:null}
    <PaymentComparison />
  </main>
}
