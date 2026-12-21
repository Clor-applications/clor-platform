# Optional screenshots on support tickets

## Client and staff check

Use disposable companies and a picture of a test screen. Never upload real credentials or personal records.

1. In Admin Centre open Support → New ticket. Write a subject and message. Send a ticket without a screenshot. The same conversation should appear in Ops.
2. Start another ticket. Select an unreadable image and check the recovery message. Select a PNG or JPG up to 8 MB. Enlarge the preview and press Escape to return to the form. Before sharing, check that no screenshot has been stored.
3. Check the sharing choice, then replace the screenshot. The replacement needs fresh consent. Remove it to send text only or check the new image and choose Send to CLOR. The Engineering report choice is independent.
4. Open the ticket as the sender, an account owner and an administrator. Check that the image only loads on request. Try the same link as a different member, a different company and a temporary support visitor. None should receive image data.
5. In Ops, check that Support can view and hide the image, that each view is recorded and that a read-only operator cannot open it. The audit entry identifies the ticket. Keep the image out of email and Engineering reports.
6. As the sender, cancel removal and check the image again. Confirm removal. Refresh Ops. The conversation should remain, the image should be gone and a fresh request should fail. Removing a picture cannot undo earlier views.

## Release checks

- Apply the platform migration before the API. Verify the deployed server can process JPEGs before publishing Admin Centre and Ops together. The web app uses a local canvas to reduce the preview. The server decodes the reduced JPEG and strips metadata. Requests use the existing JSON size limit.
- The image is stored on a separate platform row linked to this ticket until someone removes it or the ticket is deleted. Confirm retention and backup policy during owner review. Do not promise that previous copies disappear.
- For rollback restore the previous web build first. Keep the API available for viewing and removing submitted images. Leave the additive table intact during rollback.
- Local checks use the ticket test suite with intercepted mail, UI tests, the route inventory and signed-in Chrome against disposable data. Verify the hosted access rules and actual message delivery separately after approval.
