import PopupSelect from '@ui/components/pickers/PopupSelect';

/** Books opts into typing in the field; other applications keep their picker behavior. */
export default function BooksPopupSelect(props) {
  return <PopupSelect {...props} inlineSearch />;
}
