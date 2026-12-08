import {create} from 'zustand';
interface Values {search:string;category:string;guest:string;mine:boolean;section:string}
export const useUI=create<Values & {set:(value:Partial<Values>)=>void}>(set=>({search:'',category:'All',guest:'shared',mine:false,section:'All',set:value=>set(value)}));
