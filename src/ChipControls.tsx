// From Uiverse.io by WhiteNervosa - https://uiverse.io/WhiteNervosa/orange-chipmunk-72
// MIT License, Copyright (c) WhiteNervosa (WhiteNervosa)
import { Children, useId } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import './chip-controls.css'

export function ChipButton({className='',children,...props}:ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} className={`nw-chip-button ${className}`}>
    {Children.map(children,child=>typeof child==='string'||typeof child==='number'?<span className="nw-chip-text">{child}</span>:child)}
  </button>
}

type ChipCheckboxProps=Omit<InputHTMLAttributes<HTMLInputElement>,'type'|'children'> & {children:ReactNode}

export function ChipCheckbox({id,className='',children,...props}:ChipCheckboxProps) {
  const generatedId=useId()
  const inputId=id??generatedId
  return <span className={`nw-chip-holder ${className}`}>
    <input {...props} type="checkbox" id={inputId} className="nw-chip-input"/>
    <label htmlFor={inputId} className="nw-chip-check-label">
      <span className="nw-chip-face"><span className="nw-chip-inner">{children}</span></span>
    </label>
  </span>
}
