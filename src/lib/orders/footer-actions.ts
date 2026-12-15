export type OrderFooterActionTone =
	| 'green'
	| 'emerald'
	| 'indigo'
	| 'sky'
	| 'amber'
	| 'slate'
	| 'danger';

export interface OrderFooterSaveButton {
	label: string;
	disabled?: boolean;
	submitIntent: 'default' | 'save_draft';
	formNoValidate?: boolean;
	tone?: 'blue' | 'white';
}

export type OrderFooterPrimaryIcon =
	| 'check'
	| 'send'
	| 'review'
	| 'refresh'
	| 'reopen'
	| 'create';

export interface OrderFooterPrimaryAction {
	label: string;
	loadingLabel?: string;
	icon?: OrderFooterPrimaryIcon;
	tone?: OrderFooterActionTone;
	disabled?: boolean;
	loading?: boolean;
	title?: string;
	submitIntent?: 'default' | 'save_draft' | 'quote_ready' | 'cancel';
	formNoValidate?: boolean;
	onClick?: () => void;
}

export interface OrderFooterSecondaryAction {
	id: string;
	label: string;
	tone?: 'default' | 'warning' | 'danger';
	disabled?: boolean;
	title?: string;
	dividerBefore?: boolean;
	onClick: () => void;
}
