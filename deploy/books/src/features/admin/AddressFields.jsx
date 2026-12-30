import PopupSelect from '../../components/pickers/PopupSelect';
import { OverlayLayerContext } from '../../components/ui/overlayLayer';

export default function AddressFields({ address, update, stateOptions, required = true, disabled = false }) {
  return <>
    <div className="location-fields">
      <label className="ui-label">Address Line 1{required && ' *'}<input className="ui-input w-full" value={address.addressLine1} onChange={e => update('addressLine1', e.target.value)} required={required} /></label>
      <label className="ui-label">Address Line 2<input className="ui-input w-full" value={address.addressLine2 || ''} onChange={e => update('addressLine2', e.target.value)} /></label>
    </div>
    <div className="location-fields">
      <label className="ui-label">Country<input className="ui-input w-full" value={address.country} onChange={e => update('country', e.target.value)} /></label>
      <div><OverlayLayerContext.Provider value="drawer">
        <PopupSelect label={required ? 'State *' : 'State'} disabled={disabled} value={address.state} onChange={v => update('state', v)}
          options={stateOptions} placeholder="Select state" title="Select State" maxWidthClass="max-w-2xl" />
      </OverlayLayerContext.Provider></div>
      <label className="ui-label">City<input className="ui-input w-full" value={address.city} onChange={e => update('city', e.target.value)} /></label>
    </div>
  </>;
}
