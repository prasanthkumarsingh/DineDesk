import type {ReceiptCell, ReceiptRow} from '../../contracts/src/index';
export type {ReceiptRow} from '../../contracts/src/index';

export const receiptRule: ReceiptRow = {cells: [], rule: true};
export const receiptLine = (text: string, align: ReceiptCell['align'] = 'left', bold = false, gap = 0): ReceiptRow =>
    ({cells: [{text, align, bold}], gap});

export function receiptColumns(values: string[], widths: number[]): ReceiptRow {
    return {cells: values.map((text, index) => ({text, width: widths[index], align: index ? 'right' : 'left'}))};
}

export function receiptPair(left: string, right: string, bold = false): ReceiptRow {
    return {cells: [{text: left, width: 50, bold}, {text: right, width: 50, bold}]};
}
