'use client';
import {createContext,type ReactNode} from 'react';

export const PreviewV2=createContext(false);
export function PreviewV2Provider({enabled,children}:{enabled:boolean;children:ReactNode}){
  return <PreviewV2.Provider value={enabled}>{children}</PreviewV2.Provider>;
}
