import { Component, ChangeDetectionStrategy } from '@angular/core';
import { Shell } from './layout/shell';

@Component({
  selector: 'app-root',
  imports: [Shell],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '<app-shell />',
})
export class App {}
